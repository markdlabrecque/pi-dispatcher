// Report-back: the delegations still under way and the sends awaiting their finish, and a loop for as long as the server
// runs that sends each delegated session's final answer to the session that started it, which wakes its agent. Kept in
// the plugin's store, so a restart loses none. The first report's request id is the delegated session's, a later one's
// also holds the send's tool call, so each is placed once. Several sends before a finish give one report.
import {
	bool,
	type Ctx,
	type FacetHost,
	int,
	isChordError,
	method,
	obj,
	type PiRoamPrincipal,
	query,
	reportError,
	SessionId,
	str,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { SAID_MAX, SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { dispatcherPlugin } from "./plugin.ts";

/** How often the delegations under way are looked at. */
const EVERY_MS = 3_000;

/** The most looked at in one pass. */
const PASS = 200;

const Pending = dispatcherPlugin.table("pending", {
	version: 1,
	columns: { session: SessionId, from: SessionId, name: str() },
	key: ["session"],
});

/** Every session that was dispatched, kept after its report: it may not dispatch further. */
const Dispatched = dispatcherPlugin.table("dispatched", {
	version: 1,
	columns: { session: SessionId },
	key: ["session"],
});

/** Per session, the newest send awaiting its finish: `after` and `state`, the summary's answer time and outcome then. */
const Followups = dispatcherPlugin.table("followups", {
	version: 1,
	columns: { session: SessionId, from: SessionId, name: str(), call: str(), after: int(), state: str() },
	key: ["session"],
});

/** Per session, the tool call of its newest send, so a call seen again records nothing twice. */
const LastSends = dispatcherPlugin.table("last-sends", {
	version: 1,
	columns: { session: SessionId, call: str() },
	key: ["session"],
});

export const Reports = dispatcherPlugin.local("reports", {
	version: 1,
	params: {},
	members: {
		/** Whether session `session` was itself started by a dispatcher. */
		wasDispatched: method(obj({ session: SessionId }), bool()),
		/** Reports session `session`, named `name`, to session `from` once it finishes. */
		expect: method(obj({ session: SessionId, from: SessionId, name: str() })),
		/** Reports session `session`'s next finish to session `from`, for the send from tool call `call`. */
		followUp: method(obj({ session: SessionId, from: SessionId, name: str(), call: str() })),
		/** Forgets every report still owed for session `session`. */
		drop: method(obj({ session: SessionId })),
	},
});

type Row = { readonly session: SessionId; readonly from: SessionId; readonly name: string };
type Followup = Row & { readonly call: string; readonly after: number; readonly state: string };
type Summary = { answeredAt?: number } | null;

export function serveReports(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(Reports, (_params, self) => {
		const pending = self.table(Pending);
		const dispatched = self.table(Dispatched);
		const followups = self.table(Followups);
		const lastSends = self.table(LastSends);
		const things = self.get(Things, {});
		const runtime = self.registry(ServerRuntime);

		self.onLive(async (ctx) => {
			const ended = () => ctx.abortSignal?.aborted === true;
			while (!ended()) {
				const rows = await self.tx(async (tx) => (await tx.page(pending, query(Pending), PASS)).items, ctx);
				for (const row of rows) {
					try {
						if (await reported(row, ctx))
							await self.tx(async (tx) => {
								tx.delete(pending, { session: row.session });
							}, ctx);
					} catch (error) {
						if (!ended()) reportError(`dispatcher: ${row.session}'s report was not delivered`, error, ctx);
					}
				}
				const later = await self.tx(async (tx) => (await tx.page(followups, query(Followups), PASS)).items, ctx);
				for (const row of later) {
					try {
						if (await followedUp(row, ctx))
							await self.tx(async (tx) => {
								// A send that came in meanwhile is kept for its own finish.
								if ((await tx.get(followups, { session: row.session }))?.call === row.call)
									tx.delete(followups, { session: row.session });
							}, ctx);
					} catch (error) {
						if (!ended()) reportError(`dispatcher: ${row.session}'s later report was not delivered`, error, ctx);
					}
				}
				await sleep(EVERY_MS, ctx.abortSignal);
			}
		});

		/** Whether nothing is left to do for `row`: its report delivered, or one of its sessions gone. */
		async function reported(row: Row, ctx: Ctx<PiRoamPrincipal>): Promise<boolean> {
			const [facts] = await things.factsOf({ rows: [row.session] }, ctx);
			if (facts === undefined) return true;
			const state = outcome(facts.summary);
			if (state === undefined) return false;
			await deliver(row, state, 0, `dispatch-report:${row.session}`, ctx);
			return true;
		}

		/** Whether nothing is left to do for send `row`: its finish reported, or its session gone. */
		async function followedUp(row: Followup, ctx: Ctx<PiRoamPrincipal>): Promise<boolean> {
			const [facts] = await things.factsOf({ rows: [row.session] }, ctx);
			if (facts === undefined) return true;
			const state = outcome(facts.summary);
			if (state === undefined) {
				// Seen working since the send: any later finish, even the same failure again, is the one to report.
				if (row.state !== "")
					await self.tx(async (tx) => {
						if ((await tx.get(followups, { session: row.session }))?.call === row.call)
							tx.put(followups, { ...row, state: "" });
					}, ctx);
				return false;
			}
			const answered = ((facts.summary as Summary)?.answeredAt ?? 0) > row.after;
			const ended = !state.startsWith("finished") && (state !== row.state || row.state === "");
			if (!answered && !ended) return false;
			await deliver(row, state, row.after, `dispatch-report:${row.session}:${row.call}`, ctx);
			return true;
		}

		/** Sends `row.session`'s newest answer newer than `after` to `row.from`, as request `requestId`. */
		async function deliver(row: Row, state: string, after: number, requestId: string, ctx: Ctx<PiRoamPrincipal>) {
			await runtime.value.host.root(async (root) => {
				const { answers } = await (await root.get(SessionControl, { session: row.session })).answer(
					{ entries: 20 },
					root,
				);
				const newest = answers.at(-1);
				const answer = newest !== undefined && newest.at > after ? newest.text : "(no answer)";
				const head = `Report from "${row.name}" (${row.session}), which you delegated. It ${state}.`;
				try {
					await (await root.get(SessionControl, { session: row.from })).send(
						{
							text: `${head}\n\n${answer}`.slice(0, SAID_MAX),
							author: { kind: "agent", session: row.session, name: row.name },
							requestId,
							whenBusy: "followUp",
						},
						root,
					);
				} catch (error) {
					// The caller's work ended: nobody is left to tell.
					if (!isChordError(error, "forbidden") && !isChordError(error, "gone")) throw error;
				}
			}, ctx);
		}

		return {
			wasDispatched: ({ session }, ctx) =>
				self.tx(async (tx) => (await tx.get(dispatched, { session })) !== undefined, ctx),
			expect: ({ session, from, name }, ctx) =>
				self.tx(async (tx) => {
					tx.put(pending, { session, from, name });
					tx.put(dispatched, { session });
					return null;
				}, ctx),
			followUp: async ({ session, from, name, call }, ctx) => {
				const [facts] = await things.factsOf({ rows: [session] }, ctx);
				const summary = facts?.summary as Summary | undefined;
				const state = outcome(summary) ?? "";
				return self.tx(async (tx) => {
					if ((await tx.get(lastSends, { session }))?.call === call) return null;
					tx.put(lastSends, { session, call });
					// The first report, not yet due, covers the next finish.
					if ((await tx.get(pending, { session })) !== undefined && state === "") return null;
					// Replaces an older send's row: several sends before a finish give one report.
					tx.put(followups, { session, from, name, call, after: summary?.answeredAt ?? 0, state });
					return null;
				}, ctx);
			},
			drop: ({ session }, ctx) =>
				self.tx(async (tx) => {
					tx.delete(pending, { session });
					tx.delete(followups, { session });
					tx.delete(lastSends, { session });
					return null;
				}, ctx),
		};
	});
}

/** How a session's work ended, from its published summary; `undefined`: not yet (under way, or not started). */
export function outcome(summary: unknown): string | undefined {
	const facts = summary as { run?: string; busy?: number; answeredAt?: number; reason?: string } | null;
	if (facts === null || facts.busy !== 0) return undefined;
	if (facts.run === "failed") return `failed (${facts.reason ?? "unknown reason"})`;
	if (facts.run === "stopped") return "was stopped";
	return facts.run === "idle" && (facts.answeredAt ?? 0) > 0 ? "finished" : undefined;
}

function sleep(ms: number, signal: AbortSignal | undefined): Promise<void> {
	return new Promise((resolve) => {
		const done = () => {
			clearTimeout(timer);
			signal?.removeEventListener("abort", done);
			resolve();
		};
		const timer = setTimeout(done, ms);
		signal?.addEventListener("abort", done, { once: true });
	});
}
