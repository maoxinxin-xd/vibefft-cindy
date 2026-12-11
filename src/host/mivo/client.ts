import { z } from "zod";

export const mivoOrigin = "https://aigc.xindong.com";
const baseUrl = `${mivoOrigin}/api/v1`;
const remoteId = z.string().regex(/^[0-9a-f]{24}$/i);
const jsonHeader = { "Content-Type": "application/json" };

export class MivoHttpError extends Error {
	constructor(readonly status: number) {
		super(`Mivo HTTP ${status}`);
	}
}

export function createMivoClient(
	readKey: () => string | undefined,
	request: typeof fetch = fetch,
) {
	let token: string | undefined;
	let tokenKey: string | undefined;

	async function session(signal: AbortSignal) {
		const key = readKey();
		if (!key) throw new Error("Mivo is not connected");
		if (token && tokenKey === key) return token;
		const response = await request(`${baseUrl}/state/token`, {
			method: "POST",
			headers: jsonHeader,
			body: JSON.stringify({ apiKey: key }),
			signal,
		});
		if (!response.ok) throw new MivoHttpError(response.status);
		const value = z
			.object({
				session: z.string().optional(),
				token: z.string().optional(),
				access_token: z.string().optional(),
			})
			.parse(await response.json());
		const next = value.session ?? value.access_token ?? value.token;
		if (!next) throw new Error("Mivo did not return a session");
		tokenKey = key;
		token = next;
		return next;
	}

	async function api(path: string, init: RequestInit, signal: AbortSignal) {
		const send = async () => {
			const bearer = await session(signal);
			const headers = new Headers(init.headers);
			headers.set("Authorization", `Bearer ${bearer}`);
			return request(`${baseUrl}${path}`, {
				...init,
				headers,
				signal,
				redirect: "error",
			});
		};
		const response = await send();
		if (response.status !== 401) return response;
		token = undefined;
		return send();
	}

	async function createChat(signal: AbortSignal) {
		const response = await api(
			"/message/chat",
			{
				method: "POST",
				headers: jsonHeader,
				body: JSON.stringify({ type: "freeform" }),
			},
			signal,
		);
		if (!response.ok) throw new MivoHttpError(response.status);
		const result = (await response.json()) as {
			id?: unknown;
			_id?: unknown;
			chatSessionId?: unknown;
		};
		return remoteId.parse(result.id ?? result._id ?? result.chatSessionId);
	}

	async function uploadPng(
		bytes: Uint8Array<ArrayBuffer>,
		signal: AbortSignal,
	) {
		const form = new FormData();
		form.append(
			"file",
			new Blob([bytes], { type: "image/png" }),
			"vibefft-spectrogram.png",
		);
		const response = await api(
			"/file/",
			{ method: "POST", body: form },
			signal,
		);
		if (!response.ok) throw new MivoHttpError(response.status);
		const value = await response.json();
		const file = Array.isArray(value) ? value[0] : value;
		return remoteId.parse(
			file?.object_id ?? file?._id ?? file?.id ?? file?.fileId,
		);
	}

	async function downloadImage(image: string, signal: AbortSignal) {
		const pathname = image.startsWith("/")
			? image
			: (() => {
					if (remoteId.safeParse(image).success) return `/file/image/${image}`;
					const url = new URL(image);
					if (url.origin !== mivoOrigin)
						throw new Error("Unexpected Mivo image origin");
					return url.pathname;
				})();
		const match = pathname.match(
			/^(?:\/api\/v1)?\/file\/(?:image|download)\/([0-9a-f]{24})$/i,
		);
		if (!match) throw new Error("Unexpected Mivo image path");
		const sign = await api(`/file/signUrl/${match[1]}`, {}, signal);
		if (!sign.ok) throw new MivoHttpError(sign.status);
		const text = (await sign.text()).trim();
		let value: unknown;
		try {
			value = JSON.parse(text);
		} catch {
			value = text;
		}
		const signed =
			typeof value === "string"
				? value
				: z
						.object({
							url: z.string().optional(),
							signedUrl: z.string().optional(),
							signed_url: z.string().optional(),
							data: z.string().optional(),
						})
						.transform(
							(result) =>
								result.url ??
								result.signedUrl ??
								result.signed_url ??
								result.data,
						)
						.parse(value);
		if (typeof signed !== "string" || !signed)
			throw new Error("Mivo did not sign the image");
		const url = new URL(signed, mivoOrigin);
		if (url.protocol !== "https:" || url.username || url.password)
			throw new Error("Invalid signed image URL");
		const response = await request(url, { signal, redirect: "error" });
		if (!response.ok) throw new MivoHttpError(response.status);
		const mime = response.headers.get("content-type")?.split(";")[0] ?? "";
		if (!["image/png", "image/jpeg", "image/webp"].includes(mime))
			throw new Error("Unsupported output image");
		if (!response.body) throw new Error("Mivo returned an empty image");
		const chunks: Uint8Array[] = [];
		let size = 0;
		const reader = response.body.getReader();
		try {
			while (true) {
				const { value, done } = await reader.read();
				if (done) break;
				size += value.length;
				if (size > 8 * 1024 * 1024) throw new Error("Output exceeds 8 MiB");
				chunks.push(value);
			}
		} finally {
			await reader.cancel();
			reader.releaseLock();
		}
		const bytes = new Uint8Array(size);
		let offset = 0;
		for (const chunk of chunks) {
			bytes.set(chunk, offset);
			offset += chunk.length;
		}
		return { bytes, mime };
	}
	return { session, api, createChat, uploadPng, downloadImage };
}
