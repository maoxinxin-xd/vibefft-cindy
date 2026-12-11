import { afterEach, expect, test } from "bun:test";
import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/message-port";
import type { RouterClient } from "@orpc/server";
import { RPCHandler } from "@orpc/server/message-port";
import { frame } from "../contract/protocol";
import { createFrameHandler } from "./peer";
import { createHost, type HostRouter } from "./router";

const cleanup: (() => void)[] = [];
afterEach(() => {
	for (const dispose of cleanup.splice(0)) dispose();
});

test("recovers authoritative state on reopen and resyncs after a worker restart", async () => {
	const host = createHost();
	cleanup.push(host.dispose);
	const connect = () => {
		const { port1, port2 } = new MessageChannel();
		cleanup.push(() => {
			port1.close();
			port2.close();
		});
		new RPCHandler(host.router).upgrade(port2);
		port1.start();
		port2.start();
		const client: RouterClient<HostRouter> = createORPCClient(
			new RPCLink({ port: port1 }),
		);
		return client;
	};
	const first = connect();
	const idle = await first.getSnapshot();
	const running = await first.runSelfCheck();
	expect(running.phase).toBe("running");
	expect(await first.runSelfCheck()).toEqual(running);
	expect(await connect().getSnapshot()).toEqual(running);
	expect(await first.getChanges(idle)).toEqual({
		kind: "delta",
		phase: "running",
		revision: 1,
	});
	expect(await first.getChanges(running)).toEqual({ kind: "unchanged" });
	expect(
		(await first.getChanges({ ...idle, instance: crypto.randomUUID() })).kind,
	).toBe("snapshot");
});

test("Cindy's unary frame relay preserves the oRPC response", async () => {
	const host = createHost();
	cleanup.push(host.dispose);
	const handle = createFrameHandler(host.router);
	const { port1, port2 } = new MessageChannel();
	cleanup.push(() => {
		port1.close();
		port2.close();
	});
	port1.start();
	port2.onmessage = async ({ data }) =>
		port2.postMessage(await handle(frame.parse(data)));
	const client: RouterClient<HostRouter> = createORPCClient(
		new RPCLink({ port: port1 }),
	);
	expect(
		(await client.getSnapshot(undefined, { signal: AbortSignal.timeout(1000) }))
			.phase,
	).toBe("idle");
});
