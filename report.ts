// Report-back: the delegations still under way, and a loop for as long as the server runs that sends each delegated
// session's final answer to the session that started it, which wakes its agent. Kept in the plugin's store, so a
// restart loses none; the report's request id is the delegated session's, so it is placed once.
import {
	bool,
	type Ctx,
	type FacetHost,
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

export const Reports = dispatcherPlugin.local("reports", {
	version: 1,
	params: {},
	members: {
		/** Whether session `session` was itself started by a dispatcher. */
		wasDispatched: method(obj({ session: SessionId }), bool()),
		/** Reports session `session`, named `name`, to session `from` once it finishes. */
		expect: method(obj({ session: SessionId, from: SessionId, name: str() })),
	},
});

type Row = { readonly session: SessionId; readonly from: SessionId; readonly name: string };

export function serveReports(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(Reports, (_params, self) => {
		const pending = self.table(Pending);
		const dispatched = self.table(Dispatched);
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
				await sleep(EVERY_MS, ctx.abortSignal);
			}
		});

		/** Whether nothing is left to do for `row`: its report delivered, or one of its sessions gone. */
		async function reported(row: Row, ctx: Ctx<PiRoamPrincipal>): Promise<boolean> {
			const [facts] = await things.factsOf({ rows: [row.session] }, ctx);
			if (facts === undefined) return true;
			const state = outcome(facts.summary);
			if (state === undefined) return false;
			return runtime.value.host.root(async (root) => {
				const { answers } = await (await root.get(SessionControl, { session: row.session })).answer(
					{ entries: 20 },
					root,
				);
				const head = `Report from "${row.name}" (${row.session}), which you delegated. It ${state}.`;
				try {
					await (await root.get(SessionControl, { session: row.from })).send(
						{
							text: `${head}\n\n${answers.at(-1)?.text ?? "(no answer)"}`.slice(0, SAID_MAX),
							author: { kind: "agent", session: row.session, name: row.name },
							requestId: `dispatch-report:${row.session}`,
							whenBusy: "followUp",
						},
						root,
					);
				} catch (error) {
					// The caller's work ended: nobody is left to tell.
					if (!isChordError(error, "forbidden") && !isChordError(error, "gone")) throw error;
				}
				return true;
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
