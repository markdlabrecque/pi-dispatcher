// Where a delegated session starts: on the calling session's machine, in the folder the project's defaults name, when
// that machine may be used in the project and has the folder; else as the project's defaults say.

/** A location choice of the session defaults: a folder on a machine, a scratch folder, or the first one (`null`). */
export type Preset<M> =
	| { readonly kind: "folder"; readonly location: { readonly machine: M; readonly folder: string } }
	| { readonly kind: "scratch"; readonly machine: M }
	| null;

/**
 * The location to ask of the new session's making; `undefined`: ask none, so it follows the project's defaults.
 * `machine` is the caller's (`undefined`: it works nowhere). `usable`: whether it may be used in the project.
 * `place`: the folder as that machine spells it, rejecting when it isn't there.
 */
export async function onMachine<M>(
	machine: M | undefined,
	preset: Preset<M>,
	usable: (machine: M) => Promise<boolean>,
	place: (machine: M, folder: string) => Promise<{ machine: M; folder: string }>,
) {
	if (machine === undefined) return undefined;
	// The defaults already name that machine: nothing to change.
	if (preset?.kind === "folder" && preset.location.machine === machine) return undefined;
	if (!(await usable(machine))) return undefined;
	if (preset?.kind !== "folder") return { kind: "scratch" as const, machine };
	try {
		return { kind: "folder" as const, location: await place(machine, preset.location.folder) };
	} catch {
		// Missing, no folder, or the machine can't be reached.
		return undefined;
	}
}
