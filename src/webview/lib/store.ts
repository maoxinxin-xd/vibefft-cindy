import { create } from "zustand";
import type { Snapshot } from "../../contract/protocol";

type Projection = { snapshot?: Snapshot; connected: boolean };
export const useProjection = create<Projection>(() => ({ connected: false }));

export function applySnapshot(snapshot: Snapshot) {
	const current = useProjection.getState().snapshot;
	if (
		current?.instance === snapshot.instance &&
		current.revision > snapshot.revision
	)
		return;
	useProjection.setState({ connected: true, snapshot });
}
