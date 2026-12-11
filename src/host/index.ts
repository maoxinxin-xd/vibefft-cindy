import { createInterface } from "node:readline";
import { z } from "zod";
import { frame } from "../contract/protocol";
import { createFrameHandler } from "./peer";
import { createHost } from "./router";

const host = createHost();
const handle = createFrameHandler(host.router);
const request = z.object({
	jsonrpc: z.literal("2.0"),
	id: z.union([z.string(), z.number()]),
	method: z.literal("rpc"),
	params: z.object({ frame }),
});
const lines = createInterface({ input: process.stdin });
const send = (body: object) =>
	process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...body }) + "\n");

lines.on("line", async (line) => {
	let value: unknown;
	try {
		value = JSON.parse(line);
	} catch {
		send({ id: null, error: { code: -32700, message: "Invalid JSON" } });
		return;
	}
	const result = request.safeParse(value);
	if (!result.success) {
		const id = z
			.object({ id: z.union([z.string(), z.number()]) })
			.safeParse(value);
		send({
			id: id.success ? id.data.id : null,
			error: { code: -32600, message: "Invalid RPC request" },
		});
		return;
	}
	const { id, params } = result.data;
	try {
		send({ id, result: { frame: await handle(params.frame) } });
	} catch {
		send({ id, error: { code: -32000, message: "RPC transport failed" } });
	}
});
lines.on("close", host.dispose);
