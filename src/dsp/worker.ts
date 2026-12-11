import { type Ratio, ratioSize } from "../contract/formats";
import { applyImageEdit, renderSpectrogram } from "./image";
import { analyze, type Spectrogram, synthesizeEdit } from "./spectrogram";

type Command = { id: number } & (
	| {
			kind: "analyze";
			samples: Float32Array;
			/** A Nano Banana canvas, or a light display-only preview. */
			ratio: Ratio;
			/** Half-size, display-only render; the exact canvas is made at submit. */
			preview?: boolean;
	  }
	| { kind: "restore"; image: Blob }
);
export type Result = { id: number } & (
	| { kind: "source"; image: Blob }
	| { kind: "audio"; samples: Float32Array<ArrayBuffer> }
	| { kind: "error"; message: string }
);

let source: Spectrogram | undefined;
let before: Uint8ClampedArray | undefined;
let size: { width: number; height: number } = ratioSize("1:1");
let canvas = new OffscreenCanvas(size.width, size.height);

function context() {
	if (canvas.width !== size.width || canvas.height !== size.height)
		canvas = new OffscreenCanvas(size.width, size.height);
	const ctx = canvas.getContext("2d", { willReadFrequently: true });
	if (!ctx) throw new Error("Canvas context unavailable");
	return ctx;
}

self.addEventListener("message", async ({ data }: MessageEvent<Command>) => {
	try {
		if (data.kind === "analyze") {
			const canvasSize = ratioSize(data.ratio);
			size = data.preview
				? {
						width: Math.round(canvasSize.width / 2),
						height: Math.round(canvasSize.height / 2),
					}
				: canvasSize;
			source = analyze(data.samples);
			before = renderSpectrogram(source, size.width, size.height);
			context().putImageData(
				new ImageData(new Uint8ClampedArray(before), size.width, size.height),
				0,
				0,
			);
			const image = await canvas.convertToBlob({ type: "image/png" });
			self.postMessage({ id: data.id, kind: "source", image } satisfies Result);
			return;
		}
		if (!source || !before) throw new Error("Load an audio file first");
		const bitmap = await createImageBitmap(data.image);
		const ctx = context();
		try {
			const expected = size.width / size.height;
			if (Math.abs(bitmap.width / bitmap.height / expected - 1) > 0.04)
				throw new Error(
					`Edited spectrogram is ${bitmap.width}×${bitmap.height}, expected ${size.width}×${size.height}`,
				);
			ctx.clearRect(0, 0, size.width, size.height);
			ctx.drawImage(bitmap, 0, 0, size.width, size.height);
		} finally {
			bitmap.close();
		}
		const pixels = ctx.getImageData(0, 0, size.width, size.height).data;
		const target = applyImageEdit(
			source,
			before,
			pixels,
			size.width,
			size.height,
		);
		const samples = synthesizeEdit(source, target);
		self.postMessage({ id: data.id, kind: "audio", samples } satisfies Result, {
			transfer: [samples.buffer],
		});
	} catch (error) {
		self.postMessage({
			id: data.id,
			kind: "error",
			message:
				error instanceof Error ? error.message : "Audio processing failed",
		} satisfies Result);
	}
});
