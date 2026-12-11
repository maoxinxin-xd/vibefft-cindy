import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/message-port";
import type { ContractRouterClient } from "@orpc/contract";
import {
	channelName,
	type Envelope,
	frame,
	reply,
} from "../../contract/protocol";
import type { contract } from "../../contract/router";

export const inCindy = location.protocol === "cindy-ghost:";

async function exchange(
	request: Envelope,
	signal: AbortSignal,
): Promise<string> {
	const bus = inCindy ? new BroadcastChannel(channelName) : undefined;
	const socket =
		!inCindy && import.meta.env.DEV
			? new WebSocket("ws://127.0.0.1:4399/rpc")
			: undefined;
	let retry: ReturnType<typeof setInterval> | undefined;
	try {
		return await new Promise((resolve, reject) => {
			signal.addEventListener("abort", () => reject(signal.reason), {
				once: true,
			});
			const receive = (data: unknown) => {
				const result = reply.safeParse(data);
				if (!result.success || result.data.id !== request.id) return;
				if (result.data.ok) resolve(result.data.frame);
				else reject(new Error(result.data.error));
			};

			if (bus) {
				bus.onmessage = ({ data }) => receive(data);
				void fetch("/wake", { signal })
					.then((response) => {
						if (!response.ok) throw new Error("Cindy plugin could not wake");
						if (signal.aborted) return;
						bus.postMessage(request);
						retry = setInterval(() => bus.postMessage(request), 250);
					})
					.catch(reject);
			} else if (socket) {
				socket.onopen = () => socket.send(JSON.stringify(request));
				socket.onmessage = ({ data }) => {
					try {
						receive(JSON.parse(data));
					} catch {
						reject(new Error("Invalid development bridge response"));
					}
				};
				socket.onerror = () =>
					reject(new Error("Development bridge unavailable"));
				socket.onclose = () =>
					reject(new Error("Development bridge disconnected"));
			} else {
				reject(new Error("Open this build in Cindy"));
			}
		});
	} finally {
		clearInterval(retry);
		bus?.close();
		socket?.close();
	}
}

export async function callHost<T>(
	invoke: (
		client: ContractRouterClient<typeof contract>,
		signal: AbortSignal,
	) => Promise<T>,
	lifetime: AbortSignal,
): Promise<T> {
	const controller = new AbortController();
	const signal = AbortSignal.any([
		lifetime,
		controller.signal,
		AbortSignal.timeout(8500),
	]);
	signal.throwIfAborted();
	const { port1, port2 } = new MessageChannel();
	try {
		const client: ContractRouterClient<typeof contract> = createORPCClient(
			new RPCLink({ port: port1 }),
		);
		port1.start();
		return await new Promise<T>((resolve, reject) => {
			port2.onmessage = ({ data }) => {
				if (signal.aborted) return;
				const payload = frame.safeParse(data);
				if (!payload.success) return; // Ignore oRPC cancellation frames during disposal.
				const id = crypto.randomUUID();
				void exchange({ id, frame: payload.data }, signal)
					.then((result) => {
						if (!signal.aborted) port2.postMessage(result);
					})
					.catch(reject);
			};
			void invoke(client, signal).then(resolve, reject);
		});
	} finally {
		controller.abort();
		port1.close();
		port2.close();
	}
}
