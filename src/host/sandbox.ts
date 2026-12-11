import type { z } from "zod";
import {
	buildPolishPrompt,
	polishChannel,
	polishedJson,
	polishInput,
	type polishOutput,
} from "../contract/prompt";
import {
	channelName,
	envelope,
	frame,
	type Reply,
	saveChannelName,
	type saveReply,
	saveRequest,
} from "../contract/protocol";

declare const cindy: {
	send(input: {
		type: "cindy-request";
		kind: "oneshot_text";
		prompt: string;
		expectJson: boolean;
		maxTokens: number;
	}): Promise<{ ok: boolean; text?: string; errorCode?: string }>;
	library(
		input: Record<string, unknown>,
	): Promise<{ ok: boolean; cancelled?: boolean; streamId?: string }>;
	node: {
		request(input: {
			method: string;
			params: { frame: string };
			timeoutMs: number;
		}): Promise<{ ok: boolean; result?: unknown }>;
	};
};

const channel = new BroadcastChannel(channelName);
const inflight = new Set<string>();
const recent = new Map<string, Reply>();
channel.onmessage = async ({ data }) => {
	const parsed = envelope.safeParse(data);
	if (!parsed.success) return;
	const { id, frame: input } = parsed.data;
	const cached = recent.get(id);
	if (cached) {
		channel.postMessage(cached);
		return;
	}
	if (inflight.has(id) || inflight.size >= 16) return;
	inflight.add(id);
	let response: Reply = {
		id,
		ok: false,
		error: "Cindy Node worker unavailable",
	};
	try {
		const result = await cindy.node.request({
			method: "rpc",
			params: { frame: input },
			timeoutMs: 6000,
		});
		const output = frame.safeParse(
			(result.result as { frame?: unknown } | undefined)?.frame,
		);
		if (result.ok && output.success)
			response = { id, ok: true, frame: output.data };
	} catch {
		// A worker failure is returned as a transport error, never as a fabricated state.
	} finally {
		inflight.delete(id);
	}
	recent.set(id, response);
	if (recent.size > 64) {
		const first = recent.keys().next().value;
		if (first) recent.delete(first);
	}
	channel.postMessage(response);
};

const saves = new BroadcastChannel(saveChannelName);
const saveInflight = new Set<string>();
const saved = new Map<string, z.infer<typeof saveReply>>();
saves.onmessage = async ({ data }) => {
	const parsed = saveRequest.safeParse(data);
	if (!parsed.success) return;
	const { id, blob } = parsed.data;
	// biome-ignore lint/suspicious/noControlCharactersInRegex: file names must exclude control characters
	const name = parsed.data.name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_");
	const previous = saved.get(id);
	if (previous) {
		saves.postMessage(previous);
		return;
	}
	if (saveInflight.has(id)) return;
	if (saveInflight.size) {
		saves.postMessage({ id, ok: false });
		return;
	}
	saveInflight.add(id);
	let response: z.infer<typeof saveReply> = { id, ok: false };
	const extension = name.match(/\.[a-z0-9]{1,8}$/i)?.[0] ?? ".bin";
	const path = `exports/${id}${extension}`;
	let wrote = false;
	let streamId: string | undefined;
	try {
		const opened = await cindy.library({ op: "open" });
		if (!opened.ok) throw new Error("Library unavailable");
		const bytes = new Uint8Array(await blob.arrayBuffer());
		const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
		const sha256 = Array.from(digest, (value) =>
			value.toString(16).padStart(2, "0"),
		).join("");
		const stream = await cindy.library({
			op: "writeBegin",
			path,
			totalBytes: bytes.length,
			sha256,
		});
		streamId = stream.streamId;
		if (!stream.ok || !streamId) throw new Error("Could not stage export");
		const chunkSize = 256 * 1024;
		for (let offset = 0; offset < bytes.length; offset += chunkSize) {
			let chunk = "";
			for (const byte of bytes.subarray(offset, offset + chunkSize))
				chunk += String.fromCharCode(byte);
			const result = await cindy.library({
				op: "writeChunk",
				streamId,
				seq: 1 + offset / chunkSize,
				content: btoa(chunk),
				encoding: "base64",
			});
			if (!result.ok) throw new Error("Could not write export");
		}
		const stored = await cindy.library({ op: "writeCommit", streamId });
		if (!stored.ok) throw new Error("Could not commit export");
		wrote = true;
		const result = await cindy.library({
			op: "saveAs",
			path,
			name,
		});
		if (result.ok)
			response = { id, ok: true, cancelled: Boolean(result.cancelled) };
	} catch {
		// Keep the plugin panel's error generic and free of filesystem paths.
	} finally {
		if (wrote) await cindy.library({ op: "delete", path }).catch(() => {});
		else if (streamId)
			await cindy.library({ op: "writeAbort", streamId }).catch(() => {});
		saveInflight.delete(id);
	}
	saved.set(id, response);
	if (saved.size > 32) {
		const oldest = saved.keys().next().value;
		if (oldest) saved.delete(oldest);
	}
	saves.postMessage(response);
};

const polish = new BroadcastChannel(polishChannel);
const polishing = new Set<string>();
const polishReplies = new Map<string, z.infer<typeof polishOutput>>();
polish.onmessage = async ({ data }) => {
	const parsed = polishInput.safeParse(data);
	if (!parsed.success) return;
	const { id, text, duration } = parsed.data;
	const cached = polishReplies.get(id);
	if (cached) {
		polish.postMessage(cached);
		return;
	}
	if (polishing.has(id)) return;
	if (polishing.size > 0) {
		polish.postMessage({ id, ok: false, message: "已有提示词正在润色" });
		return;
	}
	polishing.add(id);
	let response: z.infer<typeof polishOutput> = {
		id,
		ok: false,
		message: "润色未完成，请重试",
	};
	try {
		const answer = await cindy.send({
			type: "cindy-request",
			kind: "oneshot_text",
			prompt: buildPolishPrompt(text, duration),
			expectJson: true,
			maxTokens: 1000,
		});
		if (answer.ok && answer.text) {
			const result = polishedJson.safeParse(JSON.parse(answer.text));
			if (result.success)
				response = { id, ok: true, text: result.data.instruction };
		} else if (answer.errorCode === "NO_CANDIDATE") {
			response = { id, ok: false, message: "Cindy 快速通道暂无可用模型" };
		}
	} catch {
		// Report model/transport failure without leaking raw model output.
	} finally {
		polishing.delete(id);
	}
	polishReplies.set(id, response);
	if (polishReplies.size > 24) {
		const oldest = polishReplies.keys().next().value;
		if (oldest) polishReplies.delete(oldest);
	}
	polish.postMessage(response);
};
