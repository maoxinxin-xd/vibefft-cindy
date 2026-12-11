import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { createMivoLogin } from "./login";

test("loopback authorization checks state and keeps credentials in the host", async () => {
	const secret = "mivo_test_fixture";
	let verifier = "";
	const upstream = async (
		input: string | URL | Request,
		init?: RequestInit,
	) => {
		const url = new URL(String(input));
		if (url.pathname.endsWith("/token")) {
			verifier = JSON.parse(String(init?.body)).codeVerifier;
			return Response.json({
				accessToken: "ticket-fixture",
				refreshToken: "refresh-fixture",
				expiresAt: Date.now() + 600_000,
				refreshExpiresAt: Date.now() + 900_000,
			});
		}
		expect(new Headers(init?.headers).get("authorization")).toBe(
			"Bearer ticket-fixture",
		);
		return Response.json({
			apiKey: secret,
			expiresAt: Date.now() + 500_000,
			renewAfter: Date.now() + 400_000,
		});
	};
	const login = createMivoLogin(
		() => undefined,
		Object.assign(upstream, { preconnect: fetch.preconnect }),
	);
	try {
		const { url } = await login.begin();
		expect(url).not.toContain(secret);
		const config = JSON.parse(
			Buffer.from(
				new URL(url).searchParams.get("config") ?? "",
				"base64url",
			).toString(),
		);
		const callback = new URL(config.callbackUrl);
		callback.searchParams.set("code", "test-code");
		callback.searchParams.set("state", "invalid");
		expect((await fetch(callback)).status).toBe(400);
		expect(login.getKey()).toBeUndefined();
		callback.searchParams.set("state", config.state);
		const response = await fetch(callback);
		expect(response.status).toBe(200);
		expect(await response.text()).not.toContain(secret);
		expect(login.getKey()).toBe(secret);
		expect(createHash("sha256").update(verifier).digest("base64url")).toBe(
			config.codeChallenge,
		);
	} finally {
		login.dispose();
	}
});
