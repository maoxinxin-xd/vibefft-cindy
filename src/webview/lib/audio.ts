import type { Ratio } from "../../contract/formats";
import { maxMediaBytes } from "../../contract/protocol";
import { sampleRate } from "../../dsp/spectrogram";
import type { Result } from "../../dsp/worker";

export async function decodeAudio(file: File) {
	if (file.size > maxMediaBytes) throw new Error("文件超过 128 MiB");
	const decoder = new OfflineAudioContext(1, 1, sampleRate);
	const audio = await decoder
		.decodeAudioData(await file.arrayBuffer())
		.catch(() => {
			throw new Error("当前浏览器无法解码这份文件的音轨");
		});
	if (audio.duration > 15 * 60) throw new Error("音轨最长支持 15 分钟");
	const mono = new OfflineAudioContext(1, audio.length, sampleRate);
	const source = mono.createBufferSource();
	source.buffer = audio;
	source.connect(mono.destination);
	source.start();
	return (await mono.startRendering()).getChannelData(0).slice();
}

export function createAudioWorker() {
	const worker = new Worker(new URL("../../dsp/worker.ts", import.meta.url), {
		type: "module",
	});
	let next = 1;
	function call(
		command:
			| {
					kind: "analyze";
					samples: Float32Array<ArrayBuffer>;
					ratio: Ratio;
					preview?: boolean;
			  }
			| { kind: "restore"; image: Blob },
		signal: AbortSignal,
	) {
		signal.throwIfAborted();
		const id = next++;
		return new Promise<Result>((resolve, reject) => {
			const dispose = () => {
				signal.removeEventListener("abort", abort);
				worker.removeEventListener("message", receive);
				worker.removeEventListener("error", failure);
			};
			const abort = () => {
				dispose();
				reject(signal.reason);
			};
			const failure = () => {
				dispose();
				reject(new Error("Audio worker unavailable"));
			};
			const receive = ({ data }: MessageEvent<Result>) => {
				if (data.id !== id) return;
				dispose();
				if (data.kind === "error") reject(new Error(data.message));
				else resolve(data);
			};
			signal.addEventListener("abort", abort, { once: true });
			worker.addEventListener("message", receive);
			worker.addEventListener("error", failure);
			worker.postMessage(
				{ ...command, id },
				command.kind === "analyze" ? [command.samples.buffer] : [],
			);
		});
	}
	return { call, dispose: () => worker.terminate() };
}
