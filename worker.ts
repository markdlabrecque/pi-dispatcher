// The dispatcher's tools on a session's worker, the main agent's only, behind code mode in the kind's namespace.
import {
	agentTool,
	arr,
	type Ctx,
	contribute,
	defineFacet,
	forbidden,
	idOf,
	obj,
	type PiRoamPrincipal,
	SessionId,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ControlAnswer } from "@earendil-works/pi-roam/v1/sessions";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	getThingWith,
	HeldThings,
	type Holding,
	SessionSettings,
	switchedTools,
	switchesTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { DispatcherKind, ProjectRow, Prompt, SessionName, SWITCHES } from "./contract.ts";
import { dispatcherPlugin } from "./plugin.ts";

type Held = { readonly value: Holding | undefined | null };

function using(held: Held, ctx: Ctx<PiRoamPrincipal>) {
	const nearest = held.value?.things.get(DispatcherKind.name)?.at(-1);
	const thing = nearest === undefined ? undefined : idOf(DispatcherKind, nearest);
	if (thing === undefined) throw forbidden("dispatcher: no Dispatcher is in effect here");
	return getThingWith(DispatcherKind, thing, "use", ctx);
}

type Settings = { readonly value: SessionSettings | undefined | null };

function dispatchTools(held: Held, settings: Settings) {
	return [
		defineTool({
			name: agentTool(DispatcherKind.name, "projects"),
			description: "Lists the projects you may start a session in: `{ projects: [{ project, name }] }`.",
			parameters: obj({}),
			structuredOutputSchema: obj({ projects: arr(ProjectRow) }),
			scope: "main",
			replay: "safe",
			execute: async (_args, _api, context) =>
				answered({ projects: await chord(async (ctx) => (await using(held, ctx)).projects({}, ctx), context) }),
		}),
		defineTool({
			name: agentTool(DispatcherKind.name, "delegate"),
			description:
				`Starts a session named \`name\` in another project (\`project\` from ${agentTool(DispatcherKind.name, "projects")}) ` +
				"and gives its agent `prompt`. It works on your machine when the project's folder is there, else where the " +
				"project says. It sees nothing of your conversation, so write the prompt to stand alone. " +
				`Answers \`{ session }\` at once. Its final answer arrives as a message when it finishes: end your turn rather than ` +
				"polling.",
			parameters: obj({ project: WorkspaceId, name: SessionName, prompt: Prompt }),
			structuredOutputSchema: obj({ session: SessionId }),
			scope: "main",
			execute: async (input, api, context) => {
				// The calling session's machine, which the new session starts on where it can.
				const machine = settings.value?.known ? settings.value.location?.machine : undefined;
				const args = { ...input, call: String(api.taskId), ...(machine === undefined ? {} : { machine }) };
				return answered(await chord(async (ctx) => (await using(held, ctx)).delegate(args, ctx), context));
			},
		}),
		defineTool({
			name: agentTool(DispatcherKind.name, "send"),
			description:
				"Gives a session you started with `delegate` more work: `prompt` (queued as a follow-up if it is busy). " +
				"Answers `{ session }` at once. Its next final answer arrives as a message when it finishes: end your turn " +
				"rather than polling.",
			parameters: obj({ session: SessionId, prompt: Prompt }),
			structuredOutputSchema: obj({ session: SessionId }),
			scope: "main",
			execute: async (input, api, context) => {
				const args = { ...input, call: String(api.taskId) };
				return answered(await chord(async (ctx) => (await using(held, ctx)).send(args, ctx), context));
			},
		}),
		defineTool({
			name: agentTool(DispatcherKind.name, "result"),
			description:
				"Reads the newest answer of a session you started with `delegate`: `{ state, answers }`; " +
				'`state: "working"` while it still runs.',
			parameters: obj({ session: SessionId }),
			structuredOutputSchema: ControlAnswer,
			scope: "main",
			replay: "safe",
			execute: async ({ session }, _api, context) =>
				answered(await chord(async (ctx) => (await using(held, ctx)).result({ session }, ctx), context)),
		}),
	];
}

export default defineFacet((host) => {
	// A registry is read from an object's `self`, which this contribution has.
	contribute(host, dispatcherPlugin.id("agent"), (part) => {
		switchedTools(part, DispatcherKind, dispatchTools(part.registry(HeldThings), part.registry(SessionSettings)));
		switchesTools(part, DispatcherKind, {
			description:
				"Dispatcher: start a session with a prompt in another project, send it more work and read its answer.",
			instructions: "Delegate only work the person asked you to hand to another project.",
			names: SWITCHES,
			seed: "Dispatcher",
			scope: "main",
		});
	});
});
