import {
	classifyPollStatus,
	classifySubmitStatus,
	type Driver,
	type DriverReply,
	renderTemplate,
	taskError,
} from "@miragari/async-exec/core";
import type { createMivoClient } from "./client";

async function readReply(
	response: Response,
): Promise<DriverReply & { status: number }> {
	// Keep only structured values the capability uses. No tokens or upstream body in errors.
	const json: unknown = response.ok ? await response.json() : undefined;
	return { status: response.status, text: "", json };
}

export function createMivoDriver(
	client: ReturnType<typeof createMivoClient>,
): Driver {
	return {
		name: "x-mivo",
		validate(execution, { label, mode }) {
			if (
				mode === "poll" &&
				execution.body &&
				typeof execution.body === "object"
			)
				return [];
			return [`${label}: x-mivo requires a body and poll completion`];
		},
		templates(execution, label) {
			return [
				{ where: `${label}.body`, value: execution.body, phase: "submit" },
			];
		},
		supportsCancel: () => false,
		pollTiming: () => ({
			intervalMs: 2000,
			maxIntervalMs: 10000,
			backoff: 1.4,
		}),
		async submit(execution, ctx) {
			const signal = AbortSignal.any([
				ctx.signal,
				AbortSignal.timeout(ctx.timeoutMs),
			]);
			let body: Record<string, unknown>;
			try {
				const rendered = (await renderTemplate(
					execution.body,
					ctx.template,
				)) as Record<string, unknown>;
				body = { ...rendered, chatSessionId: await client.createChat(signal) };
			} catch {
				return {
					kind: "fatal",
					error: taskError(
						"UPSTREAM_ERROR",
						"Could not prepare the Mivo session",
						false,
					),
				};
			}
			try {
				const response = await client.api(
					"/message",
					{
						method: "POST",
						headers: { "Content-Type": "application/json" },
						body: JSON.stringify(body),
					},
					signal,
				);
				const reply = await readReply(response);
				if (response.ok) return { kind: "accepted", reply };
				return classifySubmitStatus(reply, ctx, undefined, "Mivo");
			} catch {
				return {
					kind: "ambiguous",
					error: taskError(
						"OUTCOME_UNKNOWN",
						"Mivo may have accepted the image edit",
						"unknown",
					),
				};
			}
		},
		async poll(_execution, ctx) {
			const id = ctx.template.vars.remoteId;
			if (typeof id !== "string" || !/^[0-9a-f]{24}$/i.test(id)) {
				return {
					kind: "fatal",
					error: taskError("RESULT_INVALID", "Invalid Mivo message ID", true),
				};
			}
			const signal = AbortSignal.any([
				ctx.signal,
				AbortSignal.timeout(ctx.timeoutMs),
			]);
			try {
				const response = await client.api(`/message/${id}`, {}, signal);
				const reply = await readReply(response);
				if (response.ok) return { kind: "reply", reply };
				return classifyPollStatus(reply, ctx, undefined, "Mivo");
			} catch {
				if (ctx.signal.aborted) return { kind: "aborted" };
				return {
					kind: "transient",
					error: taskError("NETWORK", "Could not read Mivo task status", true),
				};
			}
		},
	};
}
