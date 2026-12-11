import { expect, test } from "bun:test";
import {
	availableStops,
	defaultStop,
	ratioSamples,
	ratios,
	stopScale,
	windowStops,
} from "../contract/formats";
import {
	defaultSelection,
	initialStop,
	moveSelection,
	replaceSelection,
	resizeFromEdge,
	resizeSelection,
	stepStop,
	waveformPeaks,
} from "./clips";

test("each ratio maps to one STFT frame per 1K pixel column", () => {
	expect(ratioSamples("1:1")).toBe(1024 * 512);
	const seconds = ratios.map((ratio) => ratioSamples(ratio) / 44_100);
	expect(seconds[0]).toBeCloseTo(8.92, 2);
	expect(seconds.at(-1)).toBeCloseTo(18.39, 2);
});

test("stops scale short clips up and long clips down onto 1K canvases", () => {
	const samples = windowStops.map((stop) => stop.samples);
	expect([...samples].sort((a, b) => a - b)).toEqual(samples);
	expect(windowStops[defaultStop].ratio).toBe("1:1");
	expect(stopScale(windowStops[defaultStop])).toBe(1);
	const six = windowStops.find((stop) => stop.samples === 6 * 44_100);
	expect(six && stopScale(six)).toBeCloseTo(1.98, 2);
	expect(stopScale(windowStops.at(-1) ?? windowStops[0])).toBeCloseTo(0.77, 2);
});

test("the window keeps its length while sliding and resizing", () => {
	const size = ratioSamples("1:1");
	const length = size * 3;
	expect(initialStop(length)).toBe(defaultStop);
	const initial = defaultSelection(length, defaultStop);
	expect(initial).toEqual({ start: 0, end: size });
	const later = moveSelection(initial, "end", size * 2, length);
	expect(later).toEqual({ start: size, end: size * 2 });
	const clamped = moveSelection(later, "start", length * 2, length);
	expect(clamped).toEqual({ start: length - size, end: length });
	const longest = resizeSelection(clamped, windowStops.length - 1, length);
	expect(longest.end).toBe(length);
	expect(longest.end - longest.start).toBe(24 * 44_100);
});

test("short clips are taken whole and longer stops are out of reach", () => {
	const length = 5.5 * 44_100;
	const first = initialStop(length);
	expect(windowStops[first].samples).toBe(6 * 44_100);
	expect(availableStops(length) - 1).toBe(first);
	expect(defaultSelection(length, first)).toEqual({ start: 0, end: length });
});

test("a revision keeps total duration and leaves samples outside the edit untouched", () => {
	const source = new Float32Array(4096).fill(0.25);
	const range = { start: 900, end: 3500 };
	const edit = new Float32Array(range.end - range.start).fill(-0.5);
	const result = replaceSelection(source, range, edit);
	expect(result.length).toBe(source.length);
	expect(result.subarray(0, range.start)).toEqual(
		source.subarray(0, range.start),
	);
	expect(result.subarray(range.end)).toEqual(source.subarray(range.end));
	expect(result[range.start]).toBe(source[range.start]);
	expect(result[2000]).toBe(-0.5);
	expect(source[2000]).toBe(0.25);
	expect(waveformPeaks(result).some((value) => value < 0)).toBe(true);
});

test("dragging an edge snaps the window to the nearest stop", () => {
	const length = 30 * 44_100;
	const range = { start: 44_100, end: 44_100 + ratioSamples("1:1") };
	const longer = resizeFromEdge(
		range,
		"end",
		range.start + 15.8 * 44_100,
		length,
	);
	expect(windowStops[longer.stop].ratio).toBe("16:9");
	expect(longer.range.start).toBe(range.start);
	const shorter = resizeFromEdge(
		range,
		"start",
		range.end - 6.2 * 44_100,
		length,
	);
	expect(shorter.range.end).toBe(range.end);
	expect(shorter.range.end - shorter.range.start).toBe(6 * 44_100);
	const clamped = resizeFromEdge(range, "start", -10 * 44_100, length);
	expect(clamped.range.start).toBe(0);
	const stepped = stepStop(range, defaultStop, 1, length);
	expect(stepped.stop).toBe(defaultStop + 1);
});
