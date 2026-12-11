import { z } from "zod";

/** STFT hop and sample rate shared with dsp/spectrogram.ts. */
export const sampleRate = 44_100;
export const hopSize = 512;

/**
 * Aspect ratios Mivo accepts for Nano Banana and the 1K pixel size each maps
 * to (mivo-server api/src/ai_api/v1/facade/nano.py IMAGE_RATIO_MAPPING).
 * Everything is normalised to 1K.
 */
export const ratioSizes = {
	"9:16": [768, 1376],
	"2:3": [848, 1264],
	"3:4": [896, 1200],
	"4:5": [928, 1152],
	"1:1": [1024, 1024],
	"5:4": [1152, 928],
	"4:3": [1200, 896],
	"3:2": [1264, 848],
	"16:9": [1376, 768],
	"21:9": [1584, 672],
} as const satisfies Record<string, readonly [number, number]>;

export type Ratio = keyof typeof ratioSizes;
export const ratios = Object.keys(ratioSizes) as Ratio[];
export const ratioSchema = z.enum(ratios as [Ratio, ...Ratio[]]);
export const resolution = "1K";

export function ratioSize(ratio: Ratio) {
	const [width, height] = ratioSizes[ratio];
	return { width, height };
}

/**
 * One image column per STFT frame: the clip length that fills the ratio's
 * 1K width exactly, so the model neither stretches nor squeezes time.
 */
export const ratioSamples = (ratio: Ratio) => ratioSizes[ratio][0] * hopSize;
export const ratioSeconds = (ratio: Ratio) => ratioSamples(ratio) / sampleRate;

/**
 * Selectable window lengths. Each maps to a 1K canvas; the time axis is
 * scaled to fit its width:
 * - below 8.9 s the clip is stretched onto a 1:1 canvas (6 s ≈ 2 px/frame);
 * - 8.9–18.4 s use the ratio whose width holds exactly one frame per pixel;
 * - above 18.4 s the clip is squeezed onto 21:9 (24 s ≈ 0.77 px/frame),
 *   so edited regions lose some time detail while untouched audio is kept.
 */
export type WindowStop = { samples: number; ratio: Ratio };

const seconds = (value: number) => Math.round(value * sampleRate);
export const windowStops: WindowStop[] = [
	...[2, 3, 4, 5, 6, 7, 8].map((value) => ({
		samples: seconds(value),
		ratio: "1:1" as Ratio,
	})),
	...ratios.map((ratio) => ({ samples: ratioSamples(ratio), ratio })),
	...[20, 22, 24].map((value) => ({
		samples: seconds(value),
		ratio: "21:9" as Ratio,
	})),
].sort((a, b) => a.samples - b.samples);

export const maxWindowSamples = windowStops[windowStops.length - 1].samples;
export const maxWindowSeconds = maxWindowSamples / sampleRate;
/** 11.9 s on a 1:1 canvas: the original VibeFFT one-frame-per-pixel size. */
export const defaultStop = windowStops.findIndex(
	(stop) => stop.samples === ratioSamples("1:1"),
);

/** Pixels per STFT frame on the canvas the stop uses. */
export const stopScale = (stop: WindowStop) =>
	ratioSamples(stop.ratio) / stop.samples;

/** Stops usable for a clip: those that fit, plus the first that covers it. */
export function availableStops(length: number) {
	const fit = windowStops.findIndex((stop) => stop.samples >= length);
	return fit === -1 ? windowStops.length : fit + 1;
}
