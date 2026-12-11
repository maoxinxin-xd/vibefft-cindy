import { cp, mkdir, rm } from "node:fs/promises";
import { build } from "esbuild";
import { build as buildPanel } from "vite";

const staging = "dist/package";
await rm(staging, { recursive: true, force: true });
await mkdir(staging, { recursive: true });
await Promise.all([
	cp("ghost.json", `${staging}/ghost.json`),
	cp("locales", `${staging}/locales`, { recursive: true }),
	buildPanel(),
	build({
		entryPoints: ["src/host/index.ts"],
		outfile: `${staging}/node/worker.cjs`,
		bundle: true,
		minify: true,
		platform: "node",
		format: "cjs",
		target: "node22",
	}),
	build({
		entryPoints: ["src/host/sandbox.ts"],
		outfile: `${staging}/main.js`,
		bundle: true,
		minify: true,
		platform: "browser",
		format: "iife",
		target: "es2022",
	}),
]);
