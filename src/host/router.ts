import { implement } from "@orpc/server";
import type { Snapshot } from "../contract/protocol";
import { contract } from "../contract/router";
import { createEditHandlers } from "./edit-handlers";

export function createHost(
	readKey: () => string | undefined = () => process.env.VIBEFFT_MIVO_API_KEY,
) {
	const edits = createEditHandlers(readKey);
	let state: Snapshot = {
		instance: crypto.randomUUID(),
		revision: 0,
		phase: "idle",
	};
	let timer: ReturnType<typeof setTimeout> | undefined;

	const transition = (phase: Snapshot["phase"]) => {
		state = { ...state, revision: state.revision + 1, phase };
	};

	const api = implement(contract);
	const router = api.router({
		...edits.bind(api),
		getSnapshot: api.getSnapshot.handler(() => state),
		getChanges: api.getChanges.handler(({ input }) => {
			if (
				input.instance !== state.instance ||
				input.revision > state.revision
			) {
				return { kind: "snapshot" as const, snapshot: state };
			}
			if (input.revision === state.revision)
				return { kind: "unchanged" as const };
			return {
				kind: "delta" as const,
				revision: state.revision,
				phase: state.phase,
			};
		}),
		runSelfCheck: api.runSelfCheck.handler(() => {
			if (state.phase === "running") return state;
			transition("running");
			timer = setTimeout(() => {
				timer = undefined;
				transition("passed");
			}, 700);
			return state;
		}),
	});

	return {
		router,
		dispose: () => {
			clearTimeout(timer);
			edits.dispose();
		},
	};
}

export type HostRouter = ReturnType<typeof createHost>["router"];
