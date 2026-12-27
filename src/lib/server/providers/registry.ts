import type { ProviderId } from "../../domain/types";
import type { AppDatabase } from "../db/client";
import { createRepositories } from "../db/repositories";
import { createAnthropicProvider } from "./anthropic";
import { createOpenAiProvider } from "./openai";
import type { ChatProvider, ProviderConfig } from "./types";

export function createProviderRegistry(db: AppDatabase): {
	reload(): void;
	get(id: ProviderId): ChatProvider | undefined;
	all(): ChatProvider[];
} {
	let byId = new Map<ProviderId, ChatProvider>();
	let ordered: ChatProvider[] = [];

	function reload(): void {
		const runtime = createRepositories(db).providers.listRuntime();
		const built: { id: ProviderId; provider: ChatProvider }[] = runtime.map(
			(entry) => {
				const config: ProviderConfig = {
					id: entry.id,
					name: entry.name,
					kind: entry.kind,
					baseUrl: entry.baseUrl,
					apiKey: entry.apiKey
				};
				if (entry.kind === "openai-compatible") {
					return { id: entry.id, provider: createOpenAiProvider(config) };
				}
				if (entry.kind === "anthropic-compatible") {
					return { id: entry.id, provider: createAnthropicProvider(config) };
				}
				throw new Error(`Unknown provider kind: ${entry.kind}`);
			}
		);
		byId = new Map(built.map((entry) => [entry.id, entry.provider]));
		ordered = built.map((entry) => entry.provider);
	}

	reload();

	return {
		reload,
		get(id: ProviderId): ChatProvider | undefined {
			return byId.get(id);
		},
		all(): ChatProvider[] {
			return [...ordered];
		}
	};
}
