import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { z } from "zod";
import { mivoOrigin } from "./client";

const ticket = z.object({
	accessToken: z.string().min(1),
	refreshToken: z.string().min(1),
	expiresAt: z.number(),
	refreshExpiresAt: z.number(),
});
const credential = z.object({
	apiKey: z.string().startsWith("mivo_"),
	expiresAt: z.number(),
	renewAfter: z.number(),
});
const callbackPath = "/auth/callback/vibefft";
const flowTimeout = 5 * 60_000;

async function post(
	request: typeof fetch,
	endpoint: string,
	payload: object,
	signal: AbortSignal,
	accessToken?: string,
) {
	const response = await request(`${mivoOrigin}/auth/app/${endpoint}`, {
		method: "POST",
		redirect: "error",
		signal,
		headers: {
			"Content-Type": "application/json",
			...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
		},
		body: JSON.stringify(payload),
	});
	if (!response.ok) throw new Error(`Mivo auth HTTP ${response.status}`);
	return response.json();
}

export function createMivoLogin(
	fallbackKey: () => string | undefined,
	request: typeof fetch = fetch,
) {
	const lifetime = new AbortController();
	let grant: z.infer<typeof ticket> | undefined;
	let key: z.infer<typeof credential> | undefined;
	let pending: Promise<{ url: string }> | undefined;
	let renewal: Promise<string | undefined> | undefined;
	let close: (() => void) | undefined;

	async function renew() {
		if (!grant || grant.refreshExpiresAt <= Date.now()) return;
		const signal = AbortSignal.any([
			lifetime.signal,
			AbortSignal.timeout(10000),
		]);
		if (grant.expiresAt <= Date.now() + 60_000) {
			grant = ticket.parse(
				await post(
					request,
					"refresh",
					{ refreshToken: grant.refreshToken },
					signal,
				),
			);
		}
		key = credential.parse(
			await post(request, "credentials", {}, signal, grant.accessToken),
		);
		return key.apiKey;
	}

	return {
		getKey: () =>
			fallbackKey() ??
			(key && key.expiresAt > Date.now() ? key.apiKey : undefined),
		refreshKey() {
			renewal ??= renew().finally(() => {
				renewal = undefined;
			});
			return renewal;
		},
		begin() {
			if (pending) return pending;
			pending = new Promise((resolve, reject) => {
				const state = randomBytes(32).toString("base64url");
				const verifier = randomBytes(32).toString("base64url");
				const challenge = createHash("sha256")
					.update(verifier)
					.digest("base64url");
				let redeemed = false;
				let timer: ReturnType<typeof setTimeout>;
				const finish = () => {
					clearTimeout(timer);
					server.close();
					pending = undefined;
					close = undefined;
				};
				const server = createServer(async (incoming, response) => {
					const url = new URL(incoming.url ?? "/", "http://127.0.0.1");
					const code = url.searchParams.get("code");
					if (
						incoming.method !== "GET" ||
						url.pathname !== callbackPath ||
						url.searchParams.get("state") !== state ||
						!code ||
						redeemed
					) {
						response.writeHead(400, {
							"Content-Type": "text/plain; charset=utf-8",
							"Cache-Control": "no-store",
						});
						response.end("Invalid or expired VibeFFT authorization.");
						return;
					}
					redeemed = true;
					const headers = {
						"Content-Type": "text/plain; charset=utf-8",
						"Cache-Control": "no-store",
						"Referrer-Policy": "no-referrer",
					};
					try {
						const signal = AbortSignal.any([
							lifetime.signal,
							AbortSignal.timeout(10000),
						]);
						grant = ticket.parse(
							await post(
								request,
								"token",
								{ code, state, codeVerifier: verifier },
								signal,
							),
						);
						key = credential.parse(
							await post(request, "credentials", {}, signal, grant.accessToken),
						);
						response.writeHead(200, headers);
						response.end("Mivo 已连接。可以关闭此页面并返回 VibeFFT。");
					} catch {
						response.writeHead(502, headers);
						response.end("Mivo 授权未完成。请返回 VibeFFT 重新连接。");
					} finally {
						finish();
					}
				});
				close = finish;
				server.on("error", () => {
					finish();
					reject(new Error("Could not open the local Mivo callback"));
				});
				server.listen(0, "127.0.0.1", () => {
					const address = server.address();
					if (!address || typeof address === "string") {
						finish();
						reject(new Error("Could not resolve the local Mivo callback"));
						return;
					}
					const login = new URL("/auth/app/login", mivoOrigin);
					login.searchParams.set(
						"config",
						Buffer.from(
							JSON.stringify({
								callbackType: "loopback",
								callbackUrl: `http://127.0.0.1:${address.port}${callbackPath}`,
								state,
								codeChallenge: challenge,
							}),
						).toString("base64url"),
					);
					resolve({ url: login.href });
				});
				timer = setTimeout(finish, flowTimeout);
				timer.unref();
				server.unref();
			});
			return pending;
		},
		dispose() {
			lifetime.abort();
			close?.();
			grant = undefined;
			key = undefined;
		},
	};
}
