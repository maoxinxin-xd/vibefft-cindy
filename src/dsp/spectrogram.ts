import FFT from "fft.js";
import { hopSize, maxWindowSamples, sampleRate } from "../contract/formats";

export { sampleRate };
export const fftSize = 2048;
const hop = hopSize;
const padding = fftSize / 2;

export type Spectrogram = {
	sampleCount: number;
	frames: number;
	bins: number;
	peak: number;
	magnitude: Float32Array;
	phase: Float32Array;
};

function windowSample(index: number) {
	return Math.sin((Math.PI * (index + 0.5)) / fftSize) ** 2;
}

export function analyze(samples: Float32Array): Spectrogram {
	if (!samples.length || samples.length > maxWindowSamples) {
		throw new RangeError(
			`Audio must be between 0 and ${(maxWindowSamples / sampleRate).toFixed(1)} seconds`,
		);
	}
	const fft = new FFT(fftSize);
	const frames = Math.ceil(samples.length / hop) + 1;
	const bins = fftSize / 2 + 1;
	const magnitude = new Float32Array(frames * bins);
	const phase = new Float32Array(magnitude.length);
	const time = new Float64Array(fftSize);
	const spectrum = fft.createComplexArray();
	let peak = 0;

	for (let frame = 0; frame < frames; frame++) {
		const start = frame * hop - padding;
		for (let i = 0; i < fftSize; i++)
			time[i] = (samples[start + i] ?? 0) * windowSample(i);
		fft.realTransform(spectrum, time);
		for (let bin = 0; bin < bins; bin++) {
			const real = spectrum[bin * 2];
			const imag = spectrum[bin * 2 + 1];
			const amplitude = Math.hypot(real, imag);
			const index = frame * bins + bin;
			magnitude[index] = amplitude;
			phase[index] = Math.atan2(imag, real);
			peak = Math.max(peak, amplitude);
		}
	}
	return {
		sampleCount: samples.length,
		frames,
		bins,
		peak: Math.max(peak, 1e-6),
		magnitude,
		phase,
	};
}

export function synthesize(
	spec: Spectrogram,
	magnitude = spec.magnitude,
): Float32Array<ArrayBuffer> {
	if (magnitude.length !== spec.magnitude.length)
		throw new RangeError("Invalid STFT grid");
	const fft = new FFT(fftSize);
	const spectrum = fft.createComplexArray();
	const waveform = fft.createComplexArray();
	const samples = new Float32Array(spec.sampleCount);
	const weights = new Float32Array(spec.sampleCount);

	for (let frame = 0; frame < spec.frames; frame++) {
		for (let bin = 0; bin < spec.bins; bin++) {
			const index = frame * spec.bins + bin;
			const angle = spec.phase[index];
			spectrum[bin * 2] = magnitude[index] * Math.cos(angle);
			spectrum[bin * 2 + 1] =
				bin === 0 || bin === spec.bins - 1
					? 0
					: magnitude[index] * Math.sin(angle);
		}
		fft.completeSpectrum(spectrum);
		fft.inverseTransform(waveform, spectrum);
		const start = frame * hop - padding;
		const from = Math.max(-start, 0);
		const to = Math.min(fftSize, samples.length - start);
		for (let i = from; i < to; i++) {
			const window = windowSample(i);
			samples[start + i] += waveform[i * 2] * window;
			weights[start + i] += window * window;
		}
	}
	for (let i = 0; i < samples.length; i++) samples[i] /= weights[i] || 1;
	return samples;
}

export function synthesizeEdit(spec: Spectrogram, magnitude: Float32Array) {
	if (spec.peak > 1e-6) return synthesize(spec, magnitude);
	if (!magnitude.some((value) => value > 0))
		return new Float32Array(spec.sampleCount);

	// Griffin–Lim estimates a consistent phase when the canvas has no source audio.
	const phase = Float32Array.from(
		spec.phase,
		() => Math.random() * 2 * Math.PI,
	);
	let samples = synthesize({ ...spec, phase }, magnitude);
	for (let pass = 0; pass < 8; pass++) {
		const estimate = analyze(samples);
		samples = synthesize(estimate, magnitude);
	}
	return samples;
}

export function encodeWav(samples: Float32Array) {
	const bytes = new Uint8Array(44 + samples.length * 2);
	const wav = new DataView(bytes.buffer);
	const text = new TextEncoder();
	bytes.set(text.encode("RIFF"), 0);
	wav.setUint32(4, bytes.length - 8, true);
	bytes.set(text.encode("WAVEfmt "), 8);
	wav.setUint32(16, 16, true);
	wav.setUint16(20, 1, true);
	wav.setUint16(22, 1, true);
	wav.setUint32(24, sampleRate, true);
	wav.setUint32(28, sampleRate * 2, true);
	wav.setUint16(32, 2, true);
	wav.setUint16(34, 16, true);
	bytes.set(text.encode("data"), 36);
	wav.setUint32(40, samples.length * 2, true);
	let peak = 1;
	for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
	for (let i = 0; i < samples.length; i++) {
		wav.setInt16(44 + i * 2, Math.round((samples[i] / peak) * 32767), true);
	}
	return bytes;
}
