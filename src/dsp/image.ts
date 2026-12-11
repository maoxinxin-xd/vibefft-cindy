import { magma } from "./magma";
import { analyzeMel, applyMelTargets, melBands } from "./mel";
import type { Spectrogram } from "./spectrogram";

const offset = (x: number, y: number, width: number) => (y * width + x) * 4;

function paletteIndex(value: number, min: number, max: number) {
	const scaled = Math.round((1023 * (value - min)) / (max - min));
	return Math.min(255, Math.floor((Math.max(0, scaled) * 256) / 1023));
}

export function renderSpectrogram(
	spec: Spectrogram,
	width: number,
	height = width,
) {
	const mel = analyzeMel(spec);
	const pixels = new Uint8ClampedArray(width * height * 4);
	for (let y = 0; y < height; y++) {
		const band = melBands - 1 - Math.floor((y * melBands) / height);
		for (let x = 0; x < width; x++) {
			const frame = Math.min(
				spec.frames - 1,
				Math.floor(((x + 0.5) * spec.frames) / width),
			);
			const color =
				paletteIndex(mel.log[frame * melBands + band], mel.min, mel.max) * 3;
			const index = offset(x, y, width);
			pixels[index] = magma[color];
			pixels[index + 1] = magma[color + 1];
			pixels[index + 2] = magma[color + 2];
			pixels[index + 3] = 255;
		}
	}
	return pixels;
}

function nearestColor(red: number, green: number, blue: number) {
	let best = 0;
	let distance = Number.POSITIVE_INFINITY;
	for (let color = 0; color < 256; color++) {
		const i = color * 3;
		const next =
			(red - magma[i]) ** 2 +
			(green - magma[i + 1]) ** 2 +
			(blue - magma[i + 2]) ** 2;
		if (next < distance) {
			best = color;
			distance = next;
		}
	}
	return best;
}

export function applyImageEdit(
	spec: Spectrogram,
	before: Uint8ClampedArray,
	after: Uint8ClampedArray,
	width: number,
	height = width,
) {
	if (
		height < melBands ||
		before.length !== width * height * 4 ||
		after.length !== before.length
	) {
		throw new RangeError("Edited image grid does not match source grid");
	}
	const mel = analyzeMel(spec);
	const edited = mel.log.slice();
	const cache = new Map<number, number>();
	for (let frame = 0; frame < spec.frames; frame++) {
		const x = Math.floor(((frame + 0.5) * width) / spec.frames);
		for (let band = 0; band < melBands; band++) {
			const y = Math.floor(((melBands - band - 0.5) * height) / melBands);
			const index = offset(x, y, width);
			const source =
				(before[index] << 16) | (before[index + 1] << 8) | before[index + 2];
			const target =
				(after[index] << 16) | (after[index + 1] << 8) | after[index + 2];
			if (source === target && after[index + 3] === 255) continue;
			let color = cache.get(target);
			if (color === undefined) {
				color = nearestColor(after[index], after[index + 1], after[index + 2]);
				cache.set(target, color);
			}
			const cell = frame * melBands + band;
			const initial = nearestColor(
				before[index],
				before[index + 1],
				before[index + 2],
			);
			const proposed = after[index + 3] < 128 ? 0 : color;
			if (Math.abs(proposed - initial) > 2)
				edited[cell] = mel.min + ((mel.max - mel.min) * proposed) / 255;
		}
	}
	return applyMelTargets(spec, mel.log, edited);
}
