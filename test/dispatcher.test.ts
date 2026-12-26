// The dispatcher's tools with an agent on a faux model: a session starts one in a project it has no role in.
import assert from "node:assert/strict";
import { cpSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, PI_WORKSPACE, Workspace } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import {
	owner,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testModelProvider,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { DispatcherKind } from "../contract.ts";
import { Reports } from "../report.ts";

// The server takes a plugin folder with no plugins inside it, so a copy of this one without `node_modules`.
const ROOT = join(mkdtempSync(join(tmpdir(), "dispatcher-")), "pi-dispatcher");
cpSync(fileURLToPath(new URL("../", import.meta.url)), ROOT, {
	recursive: true,
	filter: (path) => !path.endsWith("node_modules"),
});
const NS = "tools.mark__dispatcher__dispatcher__";

let t: TestServer;
let h: TestHarness;
beforeEach(async () => {
	t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
	h = await testHarness(t, { plugins: [ROOT], settings: "agent thing" }, context);
});
afterEach(async () => {
	try {
		await h?.close(context);
	} finally {
		await t?.close(context);
	}
});

/** Runs `code` as the agent's script and answers what it returned, or its error's text. */
async function script(code: string): Promise<string> {
	h.respond([
		fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxText("Done.")]),
	]);
	await h.ask("Go.", context);
	return h.results().at(-1)!.text;
}

it("starts a session in another project and reads only what it started", async () => {
	const principal = await owner(t, context);
	const { hidden, project, dispatcher } = await t.host.root(
		async (ctx) => {
			const root = await ctx.get(Workspace, { workspace: PI_WORKSPACE });
			const project = await root.makeWorkspace!(
				{ kind: Project.name, name: "Other", input: { folder: t.home } },
				ctx,
			);
			const hidden = await root.makeWorkspace!(
				{ kind: Project.name, name: "Hidden", input: { folder: t.home, private: true } },
				ctx,
			);
			const here = await ctx.get(Workspace, { workspace: h.workspace });
			const made = await here.makeThing!(
				{ kind: DispatcherKind.name, name: "Dispatcher", input: { disabled: [] } },
				ctx,
			);
			return { hidden: hidden.workspace, project: project.workspace, dispatcher: made.thing };
		},
		context,
		{ principal },
	);
	await h.held(dispatcher, () => true, context);

	const listed = await script(`return await ${NS}projects({});`);
	assert.match(listed, new RegExp(project));

	assert.doesNotMatch(listed, new RegExp(hidden));
	assert.match(
		await script(`return await ${NS}delegate({ project: "${hidden}", name: "No", prompt: "No." });`),
		/is Private/,
	);

	const made = await script(
		`return await ${NS}delegate({ project: "${project}", name: "Errand", prompt: "Say hello." });`,
	);
	const session = made.match(/"session":\s*"([^"]+)"/)?.[1];
	assert.ok(session, made);

	const read = await script(`return await ${NS}result({ session: "${session}" });`);
	assert.match(read, /"state"/);

	const refused = await script(`return await ${NS}result({ session: "${h.workspace}" });`);
	assert.match(refused, /didn't start that session/);
});

it("sends the delegated session's final answer back to the caller", async () => {
	const principal = await owner(t, context);
	const pi = await t.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	const provider = await testModelProvider(t, { workspace: pi, by: principal, script: ["42 files."] }, context);
	const { project, dispatcher } = await t.host.root(
		async (ctx) => {
			const root = await ctx.get(Workspace, { workspace: PI_WORKSPACE });
			const model = { provider, model: "faux-1", thinking: "off" } as never;
			const made = await root.makeWorkspace!(
				{ kind: Project.name, name: "Other", input: { folder: t.home, model } },
				ctx,
			);
			const here = await ctx.get(Workspace, { workspace: h.workspace });
			const thing = await here.makeThing!(
				{ kind: DispatcherKind.name, name: "Dispatcher", input: { disabled: [] } },
				ctx,
			);
			return { project: made.workspace, dispatcher: thing.thing };
		},
		context,
		{ principal },
	);
	await h.held(dispatcher, () => true, context);
	const made = await script(
		`return await ${NS}delegate({ project: "${project}", name: "Errand", prompt: "Count the files." });`,
	);
	const session = made.match(/"session":\s*"([^"]+)"/)?.[1];
	assert.ok(session, made);

	// The report arrives as an input from the delegated session, and the caller's agent answers it.
	const deadline = Date.now() + 30_000;
	let authors = "";
	while (!authors.includes(session) && Date.now() < deadline) {
		await new Promise((resolve) => setTimeout(resolve, 500));
		const read = await t.host.root(
			async (ctx) => (await ctx.get(SessionControl, { session: h.session })).answer({ entries: 50 }, ctx),
			context,
		);
		authors = JSON.stringify(read.answers.map((answer) => answer.author));
	}
	assert.match(authors, new RegExp(session));
});

it("refuses a project that disabled it, and a session that was dispatched itself", async () => {
	const principal = await owner(t, context);
	const { closed, open, dispatcher } = await t.host.root(
		async (ctx) => {
			const root = await ctx.get(Workspace, { workspace: PI_WORKSPACE });
			const make = async (name: string) =>
				(await root.makeWorkspace!({ kind: Project.name, name, input: { folder: t.home } }, ctx)).workspace;
			const closed = await make("Closed");
			const open = await make("Open");
			const thing = await root.makeThing!(
				{ kind: DispatcherKind.name, name: "Dispatcher", input: { disabled: [] } },
				ctx,
			);
			const there = await ctx.get(Workspace, { workspace: closed });
			await there.hideThing!({ thing: thing.thing, shown: false }, ctx);
			return { closed, open, dispatcher: thing.thing };
		},
		context,
		{ principal },
	);
	await h.held(dispatcher, () => true, context);
	const delegate = (project: string) =>
		script(`return await ${NS}delegate({ project: "${project}", name: "Errand", prompt: "Hello." });`);

	const listed = await script(`return await ${NS}projects({});`);
	assert.match(listed, new RegExp(open));
	assert.doesNotMatch(listed, new RegExp(closed));
	assert.match(await delegate(closed), /disabled in that project/);

	await t.host.root(
		async (ctx) => (await ctx.get(Reports, {})).expect({ session: h.session, from: h.session, name: "Me" }, ctx),
		context,
	);
	assert.match(await delegate(open), /can't dispatch further/);
});
