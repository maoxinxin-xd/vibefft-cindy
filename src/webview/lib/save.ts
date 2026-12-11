import { saveChannelName, saveReply } from "../../contract/protocol";

export async function saveInCindy(
	blob: Blob,
	name: string,
	lifetime: AbortSignal,
) {
	const signal = AbortSignal.any([lifetime, AbortSignal.timeout(180000)]);
	const id = crypto.randomUUID();
	const message = { id, name, blob };
	const bus = new BroadcastChannel(saveChannelName);
	let retry: ReturnType<typeof setInterval> | undefined;
	try {
		await fetch("/wake", { signal });
		signal.throwIfAborted();
		return await new Promise<boolean>((resolve, reject) => {
			const abort = () => reject(signal.reason);
			signal.addEventListener("abort", abort, { once: true });
			bus.onmessage = ({ data }) => {
				const response = saveReply.safeParse(data);
				if (!response.success || response.data.id !== id) return;
				signal.removeEventListener("abort", abort);
				if (response.data.ok) resolve(!response.data.cancelled);
				else reject(new Error("Cindy 未能保存音频"));
			};
			bus.postMessage(message);
			retry = setInterval(() => bus.postMessage(message), 1000);
		});
	} finally {
		clearInterval(retry);
		bus.close();
	}
}
