import { oc } from "@orpc/contract";
import { z } from "zod";
import { maxWindowSeconds, ratioSchema } from "./formats";
import { changes, editStatus, imageChunkChars, snapshot } from "./protocol";

const chunk = z
	.string()
	.min(1)
	.max(imageChunkChars)
	.regex(/^[A-Za-z0-9+/]+={0,2}$/);
const transferId = z.object({ id: z.uuid() });

export const contract = {
	prepareMivoLogin: oc.output(z.object({ url: z.url() })),
	getMivoStatus: oc.output(z.object({ connected: z.boolean() })),
	getEditStatus: oc.output(editStatus),
	beginSource: oc.output(transferId),
	appendSource: oc
		.input(transferId.extend({ index: z.number().int().nonnegative(), chunk }))
		.output(z.number().int()),
	startEdit: oc
		.input(
			transferId.extend({
				prompt: z.string().trim().min(1).max(2600),
				duration: z
					.number()
					.positive()
					.max(maxWindowSeconds + 0.01),
				ratio: ratioSchema,
			}),
		)
		.output(editStatus),
	readEditedImage: oc
		.input(transferId.extend({ offset: z.number().int().nonnegative() }))
		.output(z.string().max(imageChunkChars)),

	getSnapshot: oc.output(snapshot),
	getChanges: oc
		.input(snapshot.pick({ instance: true, revision: true }))
		.output(changes),
	runSelfCheck: oc.output(snapshot),
};
