import assert from "node:assert/strict";
import { it } from "node:test";
import { onMachine, type Preset } from "../location.ts";

const folder: Preset<string> = { kind: "folder", location: { machine: "project", folder: "/code/shop" } };
const yes = async () => true;
const place = async (machine: string, path: string) => ({ machine, folder: path });

it("takes the project's folder on the caller's machine", async () => {
	assert.deepEqual(await onMachine("caller", folder, yes, place), {
		kind: "folder",
		location: { machine: "caller", folder: "/code/shop" },
	});
});

it("keeps the project's defaults when the caller's machine lacks the folder or may not be used", async () => {
	const missing = async () => {
		throw new Error("no such folder");
	};
	assert.equal(await onMachine("caller", folder, yes, missing), undefined);
	assert.equal(await onMachine("caller", folder, async () => false, place), undefined);
	assert.equal(await onMachine(undefined, folder, yes, place), undefined);
	assert.equal(await onMachine("project", folder, yes, place), undefined);
});

it("starts in a scratch folder on the caller's machine when the project names no folder", async () => {
	assert.deepEqual(await onMachine("caller", null, yes, place), { kind: "scratch", machine: "caller" });
});
