import { existsSync } from "node:fs";
import { createDatabase } from "$lib/server/db/client";
import { seedProviders } from "$lib/server/providers/seed";
import type { Handle } from "@sveltejs/kit";

let initPromise: Promise<void> | null = null;

function ensureInitialized(): Promise<void> {
	initPromise ??= (async () => {
		const db = createDatabase(process.env.DATABASE_PATH ?? "./data/chat.db");
		const configPath = process.env.PROVIDERS_CONFIG_PATH;
		if (configPath && existsSync(configPath)) {
			seedProviders(db, configPath);
		}
	})();
	return initPromise;
}

export const handle: Handle = async ({ event, resolve }) => {
	await ensureInitialized();
	return resolve(event);
};
