import { envelope, type Reply } from "../contract/protocol";
import { createFrameHandler } from "../host/peer";
import { createHost } from "../host/router";

const host = createHost();
const handle = createFrameHandler(host.router);
const server = Bun.serve({
	hostname: "127.0.0.1",
	port: 4399,
	fetch(request, server) {
		if (
			new URL(request.url).pathname === "/rpc" &&
			request.headers.get("origin") === "http://127.0.0.1:5173" &&
			server.upgrade(request)
		)
			return;
		return new Response("Forbidden", { status: 403 });
	},
	websocket: {
		maxPayloadLength: 180000,
		async message(socket, raw) {
			if (typeof raw !== "string") return;
			let value: unknown;
			try {
				value = JSON.parse(raw);
			} catch {
				return;
			}
			const parsed = envelope.safeParse(value);
			if (!parsed.success) return;
			const { id, frame } = parsed.data;
			let response: Reply;
			try {
				response = { id, ok: true, frame: await handle(frame) };
			} catch {
				response = { id, ok: false, error: "Development host RPC failed" };
			}
			socket.send(JSON.stringify(response));
		},
	},
});
console.log(`VibeFFT dev bridge: ${server.url}rpc`);
for (const signal of ["SIGINT", "SIGTERM"] as const) {
	process.once(signal, () => {
		host.dispose();
		void server.stop(true);
	});
}
