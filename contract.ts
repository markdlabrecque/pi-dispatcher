// The dispatcher kind (`mark.dispatcher.dispatcher`): an agent tool, seeded in Pi. The sessions at and below the place
// it applies from
// may start sessions in other projects with a prompt, with no role there: the server does it as trusted code, so only
// an Admin may add, switch, move or remove one. Data only: every facet imports it.
import { admin, arr, bool, method, obj, opt, SessionId, str, viewer, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { AgentTools, switchSchemas } from "@earendil-works/pi-roam/v1/harness";
import { ControlAnswer, SAID_MAX } from "@earendil-works/pi-roam/v1/sessions";
import { messages } from "./messages.ts";
import { dispatcherPlugin } from "./plugin.ts";

/** The tools' switches, in the order Settings shows them. */
export const SWITCHES = ["projects", "delegate", "send", "result"] as const;

const { Tool, Disabled } = switchSchemas(SWITCHES);

/** A project a session may delegate to. */
export const ProjectRow = obj({ project: WorkspaceId, name: str() });

/** The prompt, leaving room for the note added after it. */
export const Prompt = str({ min: 1, max: SAID_MAX - 1_000 });

export const SessionName = str({ min: 1, max: 200 });

/** The tool call a delegation comes from: a call seen again starts nothing twice. */
export const CallId = str({ min: 1, max: 150 });

export const DispatcherKind = dispatcherPlugin.thing("dispatcher", {
	implements: AgentTools,
	version: 1,
	make: { atLeast: admin },
	placeAtLeast: admin,
	override: true,
	state: { disabled: Disabled },
	methods: {
		switchTool: method(obj({ tool: Tool, on: bool() }), Disabled),
		projects: method(obj({}), arr(ProjectRow)),
		delegate: method(
			obj({ project: WorkspaceId, name: SessionName, prompt: Prompt, call: CallId, machine: opt(MachineId) }),
			obj({ session: SessionId }),
		),
		send: method(obj({ session: SessionId, prompt: Prompt, call: CallId }), obj({ session: SessionId })),
		result: method(obj({ session: SessionId }), ControlAnswer),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["disabled"], atLeast: viewer },
		use: {
			label: messages.message("tickUse"),
			for: "agents",
			gives: ["read", "projects", "delegate", "send", "result"],
			atLeast: viewer,
		},
		edit: { label: messages.message("tickEdit"), gives: ["read", "switchTool"], atLeast: admin },
	},
	input: obj({ disabled: Disabled }),
	// Added at Root when the plugin is installed, so every session has the tools unless a place disables it.
	seed: { name: "Dispatcher", input: { disabled: [] } },
});
