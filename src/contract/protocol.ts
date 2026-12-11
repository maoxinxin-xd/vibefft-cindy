import { z } from "zod";

export const channelName = "vibefft-rpc-v1";
export const frame = z.string().max(160_000);
export const envelope = z.object({ id: z.uuid(), frame });
export type Envelope = z.infer<typeof envelope>;
export const reply = z.discriminatedUnion("ok", [
	z.object({ id: z.uuid(), ok: z.literal(true), frame }),
	z.object({ id: z.uuid(), ok: z.literal(false), error: z.string() }),
]);
export type Reply = z.infer<typeof reply>;

export const snapshot = z.object({
	instance: z.uuid(),
	revision: z.number().int().nonnegative(),
	phase: z.enum(["idle", "running", "passed"]),
});
export type Snapshot = z.infer<typeof snapshot>;
export const changes = z.discriminatedUnion("kind", [
	z.object({ kind: z.literal("snapshot"), snapshot }),
	z.object({
		kind: z.literal("delta"),
		revision: z.number(),
		phase: snapshot.shape.phase,
	}),
	z.object({ kind: z.literal("unchanged") }),
]);

export const imageChunkChars = 96_000;
export const maximumSourceImageBytes = 6 * 1024 * 1024;
export const editStatus = z.discriminatedUnion("phase", [
	z.object({ phase: z.literal("idle") }),
	z.object({ phase: z.literal("editing"), id: z.uuid() }),
	z.object({
		phase: z.literal("ready"),
		id: z.uuid(),
		mime: z.string(),
		size: z.number().int(),
	}),
	z.object({ phase: z.literal("failed"), id: z.uuid(), message: z.string() }),
]);
export type EditStatus = z.infer<typeof editStatus>;

export const maxMediaBytes = 128 * 1024 * 1024;
export const saveChannelName = "vibefft-save-v1";
export const saveRequest = z.object({
	id: z.uuid(),
	name: z.string().min(1).max(160),
	blob: z
		.instanceof(Blob)
		.refine((blob) => blob.size > 0 && blob.size <= maxMediaBytes),
});
export const saveReply = z.discriminatedUnion("ok", [
	z.object({ id: z.uuid(), ok: z.literal(true), cancelled: z.boolean() }),
	z.object({ id: z.uuid(), ok: z.literal(false) }),
]);
