import type { ProviderId } from "../../domain/types";
import type { AppDatabase } from "../db/client";
import { createRepositories } from "../db/repositories";
import { createAnthropicProvider } from "./anthropic";
import { createOpenAiProvider } from "./openai";
import type { ChatProvider, ProviderConfig } from "./types";

export function createProviderRegistry(db: AppDatabase): {
	reload(): void;
	get(id: ProviderId): ChatProvider | undefined;
	all(): { id: ProviderId; name: string; provider: ChatProvider }[];
} {
	let byId = new Map<ProviderId, ChatProvider>();
	let ordered: { id: ProviderId; name: string; provider: ChatProvider }[] = [];

	function reload(): void {
		const runtime = createRepositories(db).providers.listRuntime();
		const built: { id: ProviderId; name: string; provider: ChatProvider }[] =
			runtime.map((entry) => {
				const config: ProviderConfig = {
					id: entry.id,
					name: entry.name,
					kind: entry.kind,
					baseUrl: entry.baseUrl,
					apiKey: entry.apiKey
				};
				if (entry.kind === "openai-compatible") {
					return {
						id: entry.id,
						name: entry.name,
						provider: createOpenAiProvider(config)
					};
				}
				if (entry.kind === "anthropic-compatible") {
					return {
						id: entry.id,
						name: entry.name,
						provider: createAnthropicProvider(config)
					};
				}
				throw new Error(`Unknown provider kind: ${entry.kind}`);
			});
		byId = new Map(built.map((entry) => [entry.id, entry.provider]));
		ordered = built;
	}

	reload();

	return {
		reload,
		get(id: ProviderId): ChatProvider | undefined {
			return byId.get(id);
		},
		all(): { id: ProviderId; name: string; provider: ChatProvider }[] {
			return [...ordered];
		}
	};
}
