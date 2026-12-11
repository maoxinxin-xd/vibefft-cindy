import type { Ratio } from "../../contract/formats";
import { imageChunkChars } from "../../contract/protocol";
import { callHost } from "./rpc";

const bytesPerChunk = (imageChunkChars * 3) / 4;

export async function uploadAndEdit(
	png: Blob,
	prompt: string,
	duration: number,
	ratio: Ratio,
	signal: AbortSignal,
) {
	const { id } = await callHost(
		(rpc, signal) => rpc.beginSource(undefined, { signal }),
		signal,
	);
	const bytes = new Uint8Array(await png.arrayBuffer());
	for (let offset = 0; offset < bytes.length; offset += bytesPerChunk) {
		const part = bytes.subarray(offset, offset + bytesPerChunk);
		let characters = "";
		for (const byte of part) characters += String.fromCharCode(byte);
		const chunk = btoa(characters);
		await callHost(
			(rpc, signal) =>
				rpc.appendSource(
					{ id, index: offset / bytesPerChunk, chunk },
					{ signal },
				),
			signal,
		);
	}
	await callHost(
		(rpc, signal) => rpc.startEdit({ id, prompt, duration, ratio }, { signal }),
		signal,
	);
	return id;
}

export async function downloadEditedImage(
	id: string,
	size: number,
	mime: string,
	signal: AbortSignal,
) {
	const bytes = new Uint8Array(size);
	for (let offset = 0; offset < size; offset += bytesPerChunk) {
		const encoded = await callHost(
			(rpc, signal) => rpc.readEditedImage({ id, offset }, { signal }),
			signal,
		);
		const part = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
		if (part.length !== Math.min(bytesPerChunk, size - offset))
			throw new Error("Incomplete edited image");
		bytes.set(part, offset);
	}
	return new Blob([bytes], { type: mime });
}
