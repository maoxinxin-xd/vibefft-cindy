import { fftSize, type Spectrogram, sampleRate } from "./spectrogram";

export const melBands = 128;
export const melFloor = Math.log(1e-5);
const logStep = Math.log(6.4) / 27;
const hzToMel = (hz: number) =>
	hz < 1000 ? hz / (200 / 3) : 15 + Math.log(hz / 1000) / logStep;
const melToHz = (mel: number) =>
	mel < 15 ? mel * (200 / 3) : 1000 * Math.exp(logStep * (mel - 15));

const edges = Array.from({ length: melBands + 2 }, (_, i) =>
	melToHz((i * hzToMel(sampleRate / 2)) / (melBands + 1)),
);
const hzPerBin = sampleRate / fftSize;

const filters = Array.from({ length: melBands }, (_, index) => {
	const [lo, mid, hi] = edges.slice(index, index + 3);
	const start = Math.ceil(lo / hzPerBin);
	const end = Math.min(fftSize / 2 + 1, Math.ceil(hi / hzPerBin));
	const weights = Float32Array.from({ length: end - start }, (_, i) => {
		const hz = (start + i) * hzPerBin;
		return (
			(Math.max(0, Math.min((hz - lo) / (mid - lo), (hi - hz) / (hi - mid))) *
				2) /
			(hi - lo)
		);
	});
	return {
		start,
		weights,
		norm: weights.reduce((sum, weight) => sum + weight * weight, 0),
	};
});
type Filter = (typeof filters)[number];

function amplitude(values: Float32Array, offset: number, filter: Filter) {
	let sum = 0;
	for (let i = 0; i < filter.weights.length; i++) {
		sum += filter.weights[i] * values[offset + filter.start + i];
	}
	return sum;
}

export function analyzeMel(spec: Spectrogram) {
	const log = new Float32Array(spec.frames * melBands);
	let max = Number.NEGATIVE_INFINITY;
	for (let frame = 0; frame < spec.frames; frame++) {
		for (let band = 0; band < melBands; band++) {
			const value = Math.log(
				Math.max(
					1e-5,
					amplitude(spec.magnitude, frame * spec.bins, filters[band]),
				),
			);
			log[frame * melBands + band] = value;
			max = Math.max(max, value);
		}
	}
	const ordered = log.slice().sort();
	const rank = (ordered.length - 1) * 0.01;
	const lower = Math.floor(rank);
	const min = Math.max(
		melFloor,
		ordered[lower] +
			(ordered[Math.ceil(rank)] - ordered[lower]) * (rank - lower),
	);
	// Silence has no measured dynamic range. Use a fixed upper reference so
	// bright pixels added to a blank canvas can represent audible energy.
	return {
		log,
		min,
		max: spec.peak <= 1e-6 ? 0 : max - min < 1e-6 ? min + 1 : max,
	};
}

export function applyMelTargets(
	spec: Spectrogram,
	log: Float32Array,
	edited: Float32Array,
) {
	const output = spec.magnitude.slice();
	const targets = new Float32Array(melBands);
	for (let frame = 0; frame < spec.frames; frame++) {
		const offset = frame * spec.bins;
		let changed = false;
		for (let band = 0; band < melBands; band++) {
			const cell = frame * melBands + band;
			const same = edited[cell] === log[cell];
			changed ||= !same;
			targets[band] = same
				? amplitude(spec.magnitude, offset, filters[band])
				: edited[cell] <= melFloor + 1e-5
					? 0
					: Math.exp(edited[cell]);
		}
		if (!changed) continue;
		// Start with the original spectrum, then project onto the edited band energies.
		// Alternating sweeps reduce direction bias in overlapping filter bands.
		for (let pass = 0; pass < 8; pass++) {
			for (let i = 0; i < melBands; i++) {
				const band = pass % 2 === 0 ? i : melBands - 1 - i;
				const filter = filters[band];
				if (!filter.norm) continue;
				const step =
					(targets[band] - amplitude(output, offset, filter)) / filter.norm;
				for (let j = 0; j < filter.weights.length; j++) {
					const bin = offset + filter.start + j;
					output[bin] = Math.max(0, output[bin] + step * filter.weights[j]);
				}
			}
		}
	}
	return output;
}
