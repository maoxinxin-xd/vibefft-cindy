import { Buffer } from "node:buffer";
import { type implement, ORPCError } from "@orpc/server";
import {
	type EditStatus,
	imageChunkChars,
	maximumSourceImageBytes,
} from "../contract/protocol";
import type { contract } from "../contract/router";
import { createImageEditor } from "./mivo/edit";
import { createMivoLogin } from "./mivo/login";

export function createEditHandlers(fallbackKey: () => string | undefined) {
	const lifetime = new AbortController();
	const login = createMivoLogin(fallbackKey);
	const readKey = login.getKey;
	const editor = createImageEditor(readKey);
	let upload: { id: string; chunks: Buffer[]; bytes: number } | undefined;
	let output: Uint8Array | undefined;
	let state: EditStatus = { phase: "idle" };

	return {
		bind(api: ReturnType<typeof implement<typeof contract>>) {
			return {
				prepareMivoLogin: api.prepareMivoLogin.handler(() => login.begin()),
				getMivoStatus: api.getMivoStatus.handler(async () => {
					if (!readKey()) await login.refreshKey().catch(() => undefined);
					return { connected: Boolean(readKey()) };
				}),
				getEditStatus: api.getEditStatus.handler(() => state),
				beginSource: api.beginSource.handler(() => {
					if (state.phase === "editing")
						throw new ORPCError("CONFLICT", {
							message: "An edit is in progress",
						});
					upload = { id: crypto.randomUUID(), chunks: [], bytes: 0 };
					return { id: upload.id };
				}),
				appendSource: api.appendSource.handler(({ input }) => {
					if (
						!upload ||
						upload.id !== input.id ||
						input.index > upload.chunks.length
					) {
						throw new ORPCError("CONFLICT", {
							message: "Source upload is out of order",
						});
					}
					const chunk = Buffer.from(input.chunk, "base64");
					if (input.index < upload.chunks.length) {
						if (!upload.chunks[input.index].equals(chunk))
							throw new ORPCError("CONFLICT");
						return upload.chunks.length;
					}
					if (
						chunk.length === 0 ||
						upload.bytes + chunk.length > maximumSourceImageBytes
					) {
						throw new ORPCError("PAYLOAD_TOO_LARGE", {
							message: "Source PNG exceeds its size limit",
						});
					}
					upload.chunks.push(chunk);
					upload.bytes += chunk.length;
					return upload.chunks.length;
				}),
				startEdit: api.startEdit.handler(({ input }) => {
					if ("id" in state && state.id === input.id) return state;
					if (state.phase === "editing") throw new ORPCError("CONFLICT");
					if (!readKey())
						throw new ORPCError("UNAUTHORIZED", {
							message: "Connect Mivo first",
						});
					if (!upload || upload.id !== input.id || !upload.bytes)
						throw new ORPCError("BAD_REQUEST");
					const png = Buffer.concat(upload.chunks, upload.bytes);
					if (
						!png
							.subarray(0, 8)
							.equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
					) {
						throw new ORPCError("BAD_REQUEST", {
							message: "Expected a PNG spectrogram",
						});
					}
					upload = undefined;
					output = undefined;
					state = { phase: "editing", id: input.id };
					void editor
						.edit(
							new Uint8Array(png),
							input.prompt,
							input.duration,
							input.ratio,
							lifetime.signal,
						)
						.then((image) => {
							output = image.bytes;
							state = {
								phase: "ready",
								id: input.id,
								mime: image.mime,
								size: image.bytes.length,
							};
						})
						.catch((error: unknown) => {
							state = {
								phase: "failed",
								id: input.id,
								message:
									error instanceof Error ? error.message : "Mivo edit failed",
							};
						});
					return state;
				}),
				readEditedImage: api.readEditedImage.handler(({ input }) => {
					if (
						!output ||
						state.phase !== "ready" ||
						input.id !== state.id ||
						input.offset >= output.length
					) {
						throw new ORPCError("NOT_FOUND");
					}
					const bytesPerChunk = (imageChunkChars * 3) / 4;
					return Buffer.from(
						output.subarray(input.offset, input.offset + bytesPerChunk),
					).toString("base64");
				}),
			};
		},
		dispose() {
			lifetime.abort();
			login.dispose();
		},
	};
}
