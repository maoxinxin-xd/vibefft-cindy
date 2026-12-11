import { createExecutor, MemoryStore } from "@miragari/async-exec/core";
import type { Ratio } from "../../contract/formats";
import { buildNanoPrompt } from "../../contract/prompt";
import { createMivoClient } from "./client";
import { createMivoDriver } from "./driver";
import { nano3 } from "./nano3";

export function createImageEditor(
	readKey: () => string | undefined,
	request: typeof fetch = fetch,
) {
	const client = createMivoClient(readKey, request);
	return {
		checkConnection: (signal: AbortSignal) =>
			client.session(signal).then(() => undefined),
		async edit(
			png: Uint8Array<ArrayBuffer>,
			prompt: string,
			duration: number,
			ratio: Ratio,
			signal: AbortSignal,
		) {
			signal.throwIfAborted();
			const fileId = await client.uploadPng(
				png,
				AbortSignal.any([signal, AbortSignal.timeout(30000)]),
			);
			const executor = await createExecutor(
				{
					store: new MemoryStore(),
					drivers: [createMivoDriver(client)],
				},
				[nano3],
			);
			const stop = () => executor.stop();
			signal.addEventListener("abort", stop, { once: true });
			try {
				signal.throwIfAborted();
				const instruction = buildNanoPrompt(prompt, duration, ratio);
				const { taskId } = await executor.submit(nano3.id, {
					fileId,
					prompt: instruction,
					ratio,
				});
				const result = await executor.wait(taskId, {
					timeoutMs: 250000,
				});
				if (result?.status !== "succeeded") {
					throw new Error(
						result?.status === "unknown"
							? "Mivo may have accepted the request. Check Mivo before retrying."
							: `Mivo edit failed (${result?.error?.code ?? result?.status ?? "timeout"})`,
					);
				}
				const image = (result.result as { images?: string[] })?.images?.[0];
				if (!image) throw new Error("Mivo did not return an edited image");
				return await client.downloadImage(
					image,
					AbortSignal.any([signal, AbortSignal.timeout(30000)]),
				);
			} finally {
				signal.removeEventListener("abort", stop);
				stop();
			}
		},
	};
}
