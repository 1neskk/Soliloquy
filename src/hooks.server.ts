import { existsSync } from "node:fs";
import { getDatabase } from "$lib/server/db/client";
import { getEncryptionKey } from "$lib/server/crypto";
import { seedProviders } from "$lib/server/providers/seed";
import type { Handle } from "@sveltejs/kit";

let initPromise: Promise<void> | null = null;

function ensureInitialized(): Promise<void> {
	initPromise ??= (async () => {
		getEncryptionKey();
		const configPath = process.env.PROVIDERS_CONFIG_PATH;
		if (configPath && existsSync(configPath)) {
			seedProviders(getDatabase(), configPath);
		} else {
			getDatabase();
		}
	})();
	return initPromise;
}

export const handle: Handle = async ({ event, resolve }) => {
	await ensureInitialized();
	return resolve(event);
};
