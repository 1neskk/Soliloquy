import { readFileSync } from "node:fs";
import type { AppDatabase } from "../db/client";
import { createRepositories } from "../db/repositories";
import { parseSeedConfig } from "./seed-config";

export function seedProviders(db: AppDatabase, configPath: string): void {
	const repos = createRepositories(db);
	if (repos.providers.list().length > 0) {
		return;
	}

	const entries = parseSeedConfig(readFileSync(configPath, "utf8"));

	for (const entry of entries) {
		repos.providers.create({
			name: entry.name,
			kind: entry.kind,
			baseUrl: entry.baseUrl,
			enabled: entry.enabled,
			apiKey: entry.apiKey ?? ""
		});
	}
}
