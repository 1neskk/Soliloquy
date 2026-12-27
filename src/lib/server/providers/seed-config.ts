import { z } from "zod";
import type { ProviderKind } from "../../domain/types";

export interface SeedEntry {
	name: string;
	kind: ProviderKind;
	baseUrl: string;
	enabled: boolean;
	apiKey: string | null;
}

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

export function parseSeedConfig(text: string): SeedEntry[] {
	const parsed = seedConfigSchema.parse(JSON.parse(text));
	const entries = Array.isArray(parsed) ? parsed : parsed.providers;

	return entries.map((entry) => {
		let apiKey: string | null = null;
		if (entry.apiKeyEnv !== undefined) {
			const value = process.env[entry.apiKeyEnv];
			if (value === undefined || value === "") {
				throw new Error(
					`Seed config references ${entry.apiKeyEnv} for provider "${entry.name}", but that environment variable is not set.`
				);
			}
			apiKey = value;
		}
		return {
			name: entry.name,
			kind: entry.kind,
			baseUrl: entry.baseUrl,
			enabled: entry.enabled,
			apiKey
		};
	});
}
