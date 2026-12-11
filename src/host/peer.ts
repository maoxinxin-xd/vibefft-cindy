import { RPCHandler } from "@orpc/server/message-port";
import { frame } from "../contract/protocol";
import type { HostRouter } from "./router";

/** Cindy stdio accepts unary JSON exchanges. Scope each MessagePort to one RPC call. */
export function createFrameHandler(router: HostRouter) {
	const handler = new RPCHandler(router);
	return (input: string): Promise<string> =>
		new Promise((resolve, reject) => {
			const { port1, port2 } = new MessageChannel();
			const done = () => {
				clearTimeout(timeout);
				port1.close();
				port2.close();
			};
			const timeout = setTimeout(() => {
				done();
				reject(new Error("RPC response timed out"));
			}, 4_000);
			port1.onmessage = ({ data }) => {
				done();
				const result = frame.safeParse(data);
				if (result.success) resolve(result.data);
				else reject(new Error("Expected a unary JSON RPC frame"));
			};
			handler.upgrade(port2);
			port2.start();
			port1.postMessage(input);
		});
}
