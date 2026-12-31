// The dispatcher on the server: its switches, the delegations each made (so a session reads and sends more work only to
// sessions it started), and its methods, which act as the server for the calling session's agents.
import {
	arr,
	type Caller,
	type Ctx,
	defineFacet,
	forbidden,
	type IdOf,
	idOf,
	isChordError,
	obj,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type Reference,
	SelectionList,
	SessionId,
	sessionOf,
	str,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { MANAGE, switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { makeWorkspace, ServerRuntime, serveSelections, Things, thingServer } from "@earendil-works/pi-roam/v1/server";
import { machineAnswer, machineAvailable, placedLocation } from "@earendil-works/pi-roam/v1/server/environments";
import { SessionControl, SessionDefaultsKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { DispatcherKind, SWITCHES } from "./contract.ts";
import { onMachine } from "./location.ts";
import { dispatcherPlugin } from "./plugin.ts";
import { Reports, serveReports } from "./report.ts";

const Switches = dispatcherPlugin.thingValue(DispatcherKind, "switches", switchesValue(SWITCHES));

const Delegations = dispatcherPlugin.thingValue(DispatcherKind, "delegations", {
	version: 1,
	schema: arr(obj({ from: SessionId, call: str(), session: SessionId })),
	empty: [],
});

/** How many delegations one dispatcher remembers, newest kept. */
const REMEMBERED = 1_000;

const Projects = dispatcherPlugin.selection("projects", { kinds: [Project], depth: "everything", sort: [] });

const KNOWN = [...SWITCHES, MANAGE] as const;
const inKindOrder = (names: readonly string[]) => KNOWN.filter((name) => names.includes(name));

export default defineFacet((host) => {
	serveSelections(host, [Projects]);
	serveReports(host);
	thingServer(host, DispatcherKind, {
		values: [Switches, Delegations],
		implement: ({ thing, caller, self: object }) => {
			const switches = Switches.at(object, thing);
			const delegations = Delegations.at(object, thing);
			const runtime = object.registry(ServerRuntime);
			const asServer = <T>(fn: (root: Ctx<PiRoamPrincipal>) => Promise<T>, ctx: Ctx<PiRoamPrincipal>) =>
				runtime.value.host.root(fn, ctx);

			/** The calling session, once this thing is the one in effect there with `tool` on. */
			async function calling(tool: (typeof SWITCHES)[number], root: Ctx<PiRoamPrincipal>) {
				const from = sessionCaller(caller);
				const info = await infoOf(from, root);
				if (info === undefined) throw forbidden("dispatcher: your session's work ended");
				if ((await inEffectAt(from, root)) !== thing)
					throw forbidden(
						"dispatcher: the Dispatcher these tools came from is no longer in effect for your session",
					);
				if (switches.value.value.includes(tool)) throw forbidden("dispatcher: this tool is switched off here");
				return { from, name: info.name };
			}

			return {
				disabled: () => object.derive([switches.value], ([off]) => inKindOrder(off)),
				switchTool: async ({ tool, on }, ctx) => {
					let written: (typeof KNOWN)[number][] = [];
					await switches.update((off) => {
						written = inKindOrder(on ? off.filter((name) => name !== tool) : [...off, tool]);
						return written;
					}, ctx);
					return written;
				},
				projects: (_args, ctx) =>
					asServer(async (root) => {
						await calling("projects", root);
						const open: { project: WorkspaceId; name: string }[] = [];
						for (const project of await allProjects(root)) {
							const info = await infoOf(project, root);
							if (info !== undefined && !info.private && !(await disabledAt(project, root)))
								open.push({ project, name: info.name });
						}
						return open;
					}, ctx),
				delegate: ({ project, name, prompt, call, machine }, ctx) =>
					asServer(async (root) => {
						const { from, name: fromName } = await calling("delegate", root);
						let session = delegations.value.value.find((d) => d.from === from && d.call === call)?.session;
						if (session === undefined) {
							if (await (await root.get(Reports, {})).wasDispatched({ session: from }, root))
								throw forbidden("dispatcher: a dispatched session can't dispatch further");
							const info = await infoOf(project, root);
							if (info === undefined || info.kind !== Project.name)
								throw forbidden(`dispatcher: ${project} is no live project`);
							if (info.private) throw forbidden("dispatcher: that project is Private");
							if (await disabledAt(project, root))
								throw forbidden("dispatcher: the Dispatcher is disabled in that project");
							const things = await root.get(Things, {});
							const by = { kind: "agent", session: from } as const;
							const location = await onMachine(
								machine,
								await presetAt(project, root),
								async (machine) => {
									const caller = { kind: "agent", session: from } as const;
									return machineAvailable(caller, await machineAnswer(things, project, machine, caller, root));
								},
								(machine, folder) => placedLocation(project, { machine, folder }, root),
							);
							const made = await makeWorkspace(
								things,
								SessionWorkspace,
								{ workspace: project, name, input: location === undefined ? {} : { location }, by },
								root,
							);
							session = sessionOf(made.workspace);
							const row = { from, call, session };
							await delegations.update((rows) => [...rows, row].slice(-REMEMBERED), root);
						}
						await (await root.get(Reports, {})).expect({ session, from, name }, root);
						const control = await root.get(SessionControl, { session });
						await control.send(
							{
								text: `${prompt}\n\n(Delegated by the session "${fromName}", ${from}. Your final answer is sent to it when you finish, so end with the result.)`,
								author: { kind: "agent", session: from, name: fromName },
								requestId: `dispatch:${from}:${call}`,
								whenBusy: "followUp",
							},
							root,
						);
						return { session };
					}, ctx),
				send: ({ session, prompt, call }, ctx) =>
					asServer(async (root) => {
						const { from, name: fromName } = await calling("send", root);
						if (!delegations.value.value.some((d) => d.from === from && d.session === session))
							throw forbidden("dispatcher: your session didn't start that session");
						const reports = await root.get(Reports, {});
						const refuse = async (why: string) => {
							await reports.drop({ session }, root);
							return forbidden(`dispatcher: ${why}`);
						};
						const info = await infoOf(session, root);
						if (info === undefined) throw await refuse("that session's work ended");
						const project = info.parent;
						const open = project === null ? undefined : await infoOf(project, root);
						if (project === null || open === undefined || open.kind !== Project.name)
							throw await refuse(`${project ?? "its project"} is no live project`);
						if (open.private) throw await refuse("that project is Private");
						if (await disabledAt(project, root)) throw await refuse("the Dispatcher is disabled in that project");
						// The baseline is taken before the work is sent, so its finish counts as newer.
						await reports.followUp({ session, from, name: info.name, call }, root);
						await (await root.get(SessionControl, { session })).send(
							{
								text: `${prompt}\n\n(Sent by the session "${fromName}", ${from}. Your final answer is sent to it when you finish.)`,
								author: { kind: "agent", session: from, name: fromName },
								requestId: `dispatch-send:${from}:${call}`,
								whenBusy: "followUp",
							},
							root,
						);
						return { session };
					}, ctx),
				result: ({ session }, ctx) =>
					asServer(async (root) => {
						const { from } = await calling("result", root);
						if (!delegations.value.value.some((d) => d.from === from && d.session === session))
							throw forbidden("dispatcher: your session didn't start that session");
						return (await root.get(SessionControl, { session })).answer({}, root);
					}, ctx),
			};
		},
		making: async ({ thing, input }, ctx) => {
			await Switches.start(thing, inKindOrder(input.disabled), ctx);
		},
	});
});

function sessionCaller(caller: Caller) {
	if (caller.kind !== "agent") throw forbidden("dispatcher: only a session's agents delegate");
	return caller.session;
}

/** The location of the nearest session defaults not hidden at `project`. */
async function presetAt(project: WorkspaceId, root: Ctx<PiRoamPrincipal>) {
	const list = await root.get(ThingsList, { workspace: project, kind: SessionDefaultsKind.name, from: "" });
	let thing: IdOf<typeof SessionDefaultsKind> | undefined;
	try {
		const listed = await list.list.watch(root);
		await listed.stop();
		const nearest = listed.value.rows.findLast((row) => !row.hidden);
		thing = nearest === undefined ? undefined : idOf(SessionDefaultsKind, nearest);
	} finally {
		list.release();
	}
	if (thing === undefined) return null;
	const defaults = await root.get(SessionDefaultsKind.contract, { workspace: project, thing });
	try {
		return (await until(defaults.defaults!, () => true, root)).location;
	} finally {
		defaults.release();
	}
}

/** The nearest dispatcher not hidden at `session`. */
async function inEffectAt(session: WorkspaceId, root: Ctx<PiRoamPrincipal>) {
	const nearest = (await dispatchersAt(session, root)).findLast((row) => !row.hidden);
	return nearest === undefined ? undefined : idOf(DispatcherKind, nearest);
}

/**
 * Whether `workspace` is closed to dispatching into it: a Dispatcher reaches it and every one is disabled there. With
 * none reaching it (the Dispatcher lives in one session), it is open.
 */
async function disabledAt(workspace: WorkspaceId, root: Ctx<PiRoamPrincipal>) {
	const rows = await dispatchersAt(workspace, root);
	return rows.length > 0 && rows.every((row) => row.hidden);
}

/** The dispatchers at and coming down to `workspace`, nearest last. */
async function dispatchersAt(workspace: WorkspaceId, root: Ctx<PiRoamPrincipal>) {
	const things = await root.get(ThingsList, { workspace, kind: DispatcherKind.name, from: "" });
	try {
		const listed = await things.list.watch(root);
		await listed.stop();
		return listed.value.rows;
	} finally {
		things.release();
	}
}

/** A live workspace's name, kind, parent and whether it is Private; `undefined`: archived, removed or none. */
async function infoOf(workspace: WorkspaceId, root: Ctx<PiRoamPrincipal>) {
	let place: Reference<typeof Workspace> | undefined;
	try {
		place = await root.get(Workspace, { workspace });
		const info = await until(place.info, () => true, root);
		return { name: info.name, kind: info.kind, parent: info.parent, private: info.present && info.private };
	} catch (error) {
		if (isChordError(error, "forbidden")) return undefined;
		throw error;
	} finally {
		place?.release();
	}
}

/** Every live project's id. */
async function allProjects(root: Ctx<PiRoamPrincipal>): Promise<WorkspaceId[]> {
	const list = await root.get(SelectionList, {
		screen: dispatcherPlugin.id("projects"),
		selection: Projects.name,
		workspace: PI_WORKSPACE,
	});
	try {
		const followed = await list.list.watch(root);
		followed.start(async () => {});
		try {
			while (followed.value.moreAfter) await list.more(root);
			return followed.value.rows.map((row) => row.row as WorkspaceId);
		} finally {
			await followed.stop();
		}
	} finally {
		list.release();
	}
}
