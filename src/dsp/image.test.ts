import { expect, test } from "bun:test";
import { applyImageEdit, renderSpectrogram } from "./image";
import { magma } from "./magma";
import { analyze, sampleRate, synthesize, synthesizeEdit } from "./spectrogram";

test("an identical spectrogram preserves every original magnitude", () => {
	const input = Float32Array.from({ length: 4096 }, (_, i) =>
		Math.sin((2 * Math.PI * 440 * i) / sampleRate),
	);
	const spec = analyze(input);
	const before = renderSpectrogram(spec, 128);
	expect(applyImageEdit(spec, before, before, 128)).toEqual(
		spec.magnitude.slice(),
	);
	const opaqueBlack = before.map((_, index) => (index % 4 === 3 ? 255 : 0));
	const edited = applyImageEdit(spec, before, opaqueBlack, 128);
	const restored = synthesize(spec, edited);
	const energy = (samples: Float32Array) =>
		samples.reduce((total, value) => total + value * value, 0);
	expect(energy(restored)).toBeLessThan(energy(input) * 0.05);
	expect(
		before.some((value, i) => i % 4 === 0 && value !== before[i + 1]),
	).toBe(true);
});

test("a wide spectrogram round-trips without changing magnitudes", () => {
	const input = Float32Array.from({ length: 8192 }, (_, i) =>
		Math.sin((2 * Math.PI * 880 * i) / sampleRate),
	);
	const spec = analyze(input);
	const before = renderSpectrogram(spec, 300, 128);
	expect(before.length).toBe(300 * 128 * 4);
	expect(applyImageEdit(spec, before, before, 300, 128)).toEqual(
		spec.magnitude.slice(),
	);
});

test("a squeezed canvas (more frames than columns) keeps untouched audio", () => {
	const input = Float32Array.from({ length: 65_536 }, (_, i) =>
		Math.sin((2 * Math.PI * 660 * i) / sampleRate),
	);
	const spec = analyze(input);
	expect(spec.frames).toBeGreaterThan(100);
	const before = renderSpectrogram(spec, 64, 128);
	expect(applyImageEdit(spec, before, before, 64, 128)).toEqual(
		spec.magnitude.slice(),
	);
});

test("drawing energy on a silent canvas reconstructs audible samples", () => {
	const spec = analyze(new Float32Array(8192));
	const before = renderSpectrogram(spec, 128);
	const unchanged = applyImageEdit(spec, before, before, 128);
	expect(synthesizeEdit(spec, unchanged).some(Boolean)).toBe(false);
	const after = before.slice();
	for (let y = 95; y < 99; y++) {
		for (let x = 24; x < 104; x++)
			after.set(magma.slice(750, 753), (y * 128 + x) * 4);
	}
	const samples = synthesizeEdit(
		spec,
		applyImageEdit(spec, before, after, 128),
	);
	expect(samples.length).toBe(spec.sampleCount);
	expect(samples.every(Number.isFinite)).toBe(true);
	expect(samples.some((sample) => Math.abs(sample) > 0.001)).toBe(true);
});
