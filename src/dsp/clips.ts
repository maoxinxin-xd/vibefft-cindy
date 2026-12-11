import { availableStops, defaultStop, windowStops } from "../contract/formats";
import { sampleRate } from "./spectrogram";

export type Selection = { start: number; end: number };

/** Stop a freshly loaded clip starts with: 11.9 s, or the first that covers it. */
export const initialStop = (length: number) =>
	Math.min(defaultStop, availableStops(length) - 1);

/** Window length for a stop; clips shorter than it are taken whole. */
export const windowSamples = (stop: number, length: number) =>
	Math.min(windowStops[stop].samples, length);

export function defaultSelection(length: number, stop: number): Selection {
	return { start: 0, end: windowSamples(stop, length) };
}

/** Resize to a new stop, keeping the start where possible. */
export function resizeSelection(
	range: Selection,
	stop: number,
	length: number,
): Selection {
	const size = windowSamples(stop, length);
	const start = Math.max(0, Math.min(range.start, length - size));
	return { start, end: start + size };
}

/**
 * The window has a fixed length set by its ratio. Dragging either handle
 * slides the whole window so that handle lands on `position`.
 */
/**
 * Drag one edge: the window length snaps to the nearest stop the clip can
 * hold while the opposite edge stays put (or the window slides when it would
 * run past either end of the clip).
 */
export function resizeFromEdge(
	range: Selection,
	edge: keyof Selection,
	position: number,
	length: number,
): { range: Selection; stop: number } {
	const desired =
		edge === "end" ? position - range.start : range.end - position;
	let stop = 0;
	for (let index = 1; index < availableStops(length); index++) {
		if (
			Math.abs(windowSamples(index, length) - desired) <
			Math.abs(windowSamples(stop, length) - desired)
		)
			stop = index;
	}
	const size = windowSamples(stop, length);
	const start =
		edge === "end"
			? Math.min(range.start, length - size)
			: Math.max(0, Math.min(range.end - size, length - size));
	return { range: { start, end: start + size }, stop };
}

/** Step to the neighbouring stop (keyboard), anchored like an edge drag. */
export function stepStop(
	range: Selection,
	stop: number,
	direction: -1 | 1,
	length: number,
) {
	const next = Math.max(
		0,
		Math.min(availableStops(length) - 1, stop + direction),
	);
	const size = windowSamples(next, length);
	const start = Math.max(0, Math.min(range.start, length - size));
	return { range: { start, end: start + size }, stop: next };
}

export function moveSelection(
	range: Selection,
	endpoint: keyof Selection,
	position: number,
	length: number,
): Selection {
	const size = range.end - range.start;
	const target = Math.round(position) - (endpoint === "end" ? size : 0);
	const start = Math.max(0, Math.min(target, length - size));
	return { start, end: start + size };
}

export function replaceSelection(
	source: Float32Array,
	range: Selection,
	edited: Float32Array,
) {
	if (
		!Number.isInteger(range.start) ||
		!Number.isInteger(range.end) ||
		range.start < 0 ||
		range.end > source.length ||
		range.end <= range.start ||
		edited.length !== range.end - range.start
	) {
		throw new RangeError("Edited audio does not match the selected range");
	}
	const result = source.slice();
	const fade = Math.min(
		Math.floor(edited.length / 2),
		Math.round(sampleRate * 0.012),
	);
	for (let i = 0; i < edited.length; i++) {
		const index = range.start + i;
		const left = range.start > 0 && fade > 0 ? i / fade : 1;
		const right =
			range.end < source.length && fade > 0
				? (edited.length - 1 - i) / fade
				: 1;
		const blend = Math.min(1, left, right);
		const sample = Number.isFinite(edited[i])
			? Math.max(-1, Math.min(1, edited[i]))
			: source[index];
		result[index] = source[index] * (1 - blend) + sample * blend;
	}
	return result;
}

export function waveformPeaks(samples: Float32Array, width = 1024) {
	const peaks = new Float32Array(width * 2);
	for (let i = 0; i < width; i++) {
		const from = Math.min(
			samples.length - 1,
			Math.floor((i * samples.length) / width),
		);
		const to = Math.max(
			from + 1,
			Math.floor(((i + 1) * samples.length) / width),
		);
		for (let j = from; j < to; j++) {
			peaks[i * 2] = Math.min(peaks[i * 2], samples[j]);
			peaks[i * 2 + 1] = Math.max(peaks[i * 2 + 1], samples[j]);
		}
	}
	return peaks;
}
