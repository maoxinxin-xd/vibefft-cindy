import { polishChannel, polishOutput } from "../../contract/prompt";
import { inCindy } from "./rpc";

export async function polishPrompt(
	text: string,
	duration: number,
	lifetime: AbortSignal,
) {
	if (!inCindy) throw new Error("请在 Cindy 中使用提示词润色");
	const signal = AbortSignal.any([lifetime, AbortSignal.timeout(70000)]);
	const bus = new BroadcastChannel(polishChannel);
	const id = crypto.randomUUID();
	let retry: ReturnType<typeof setInterval> | undefined;
	try {
		const wake = await fetch("/wake", { signal });
		if (!wake.ok) throw new Error("无法唤醒 Cindy 插件");
		signal.throwIfAborted();
		return await new Promise<string>((resolve, reject) => {
			signal.addEventListener("abort", () => reject(signal.reason), {
				once: true,
			});
			bus.onmessage = ({ data }) => {
				const result = polishOutput.safeParse(data);
				if (!result.success || result.data.id !== id) return;
				if (result.data.ok) resolve(result.data.text);
				else reject(new Error(result.data.message));
			};
			const send = () => bus.postMessage({ id, text, duration });
			send();
			retry = setInterval(send, 500);
		});
	} finally {
		clearInterval(retry);
		bus.close();
	}
}
