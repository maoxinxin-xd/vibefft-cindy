import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react-swc";
import { defineConfig } from "vite";

export default defineConfig({
	root: fileURLToPath(new URL("./src/webview", import.meta.url)),
	base: "./",
	plugins: [react(), tailwindcss()],
	build: {
		outDir: fileURLToPath(new URL("./dist/package/panel", import.meta.url)),
		emptyOutDir: true,
		modulePreload: { polyfill: false },
	},
});
