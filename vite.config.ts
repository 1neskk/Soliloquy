import { sveltekit } from "@sveltejs/kit/vite";
import tailwindcss from "@tailwindcss/vite";
import { loadEnv } from "vite";
import { defineConfig } from "vitest/config";

export default defineConfig(({ mode }) => {
	// Vite doesn't put .env into process.env, but our server code reads it there.
	if (mode !== "test") {
		Object.assign(process.env, loadEnv(mode, process.cwd(), ""));
	}
	return {
		plugins: [tailwindcss(), sveltekit()],
		test: {
			include: ["tests/**/*.test.ts"]
		}
	};
});
