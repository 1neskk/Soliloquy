import { readFileSync } from "node:fs";
import { z } from "zod";
import type { AppDatabase } from "../db/client";
import { createRepositories } from "../db/repositories";

const seedEntrySchema = z.object({
	name: z.string().min(1),
	kind: z.enum(["openai-compatible", "anthropic-compatible"]),
	baseUrl: z.string().min(1),
	enabled: z.boolean().default(true),
	apiKeyEnv: z.string().min(1).optional()
});

const seedConfigSchema = z.union([
	z.array(seedEntrySchema),
	z.object({ providers: z.array(seedEntrySchema) })
]);

export function seedProviders(db: AppDatabase, configPath: string): void {
	const repos = createRepositories(db);
	if (repos.providers.list().length > 0) {
		return;
	}

	const parsed = seedConfigSchema.parse(
		JSON.parse(readFileSync(configPath, "utf8"))
	);
	const entries = Array.isArray(parsed) ? parsed : parsed.providers;

	for (const entry of entries) {
		let key: string | null = null;
		if (entry.apiKeyEnv !== undefined) {
			const value = process.env[entry.apiKeyEnv];
			if (value === undefined || value === "") {
				throw new Error(
					`Seed config references ${entry.apiKeyEnv} for provider "${entry.name}", but that environment variable is not set.`
				);
			}
			key = value;
		}
		repos.providers.create(
			{
				name: entry.name,
				kind: entry.kind,
				baseUrl: entry.baseUrl,
				enabled: entry.enabled,
				apiKey: ""
			},
			key
		);
	}
}
