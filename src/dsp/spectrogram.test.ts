import { expect, test } from "bun:test";
import { analyze, encodeWav, sampleRate, synthesize } from "./spectrogram";

test("phase-preserving STFT round-trip keeps duration and waveform", () => {
	const source = Float32Array.from(
		{ length: 2451 },
		(_, i) => 0.4 * Math.sin((2 * Math.PI * 440 * i) / sampleRate),
	);
	const restored = synthesize(analyze(source));
	expect(restored.length).toBe(source.length);
	let maxError = 0;
	for (let i = 0; i < source.length; i++)
		maxError = Math.max(maxError, Math.abs(source[i] - restored[i]));
	expect(maxError).toBeLessThan(0.00001);
	const wav = encodeWav(restored);
	expect(new TextDecoder().decode(wav.slice(0, 4))).toBe("RIFF");
	expect(new DataView(wav.buffer).getUint32(40, true)).toBe(source.length * 2);
});

test("removing frequency magnitudes silences reconstructed audio", () => {
	const input = analyze(Float32Array.from([1, 0.5, -0.25, 0.05]));
	expect(synthesize(input, new Float32Array(input.magnitude.length))).toEqual(
		new Float32Array(4),
	);
});
