import { asProviderId } from "$lib/domain/types";
import { getDatabase } from "$lib/server/db/client";
import { createRepositories, type RuntimeProvider } from "$lib/server/db/repositories";
import { createAnthropicProvider } from "$lib/server/providers/anthropic";
import { createOpenAiProvider } from "$lib/server/providers/openai";
import type { ChatProvider, ProviderConfig } from "$lib/server/providers/types";

function buildProvider(runtime: RuntimeProvider): ChatProvider {
	const config: ProviderConfig = {
		id: runtime.id,
		name: runtime.name,
		kind: runtime.kind,
		baseUrl: runtime.baseUrl,
		apiKey: runtime.apiKey
	};
	if (runtime.kind === "openai-compatible") {
		return createOpenAiProvider(config);
	}
	if (runtime.kind === "anthropic-compatible") {
		return createAnthropicProvider(config);
	}
	throw new Error(`Unknown provider kind: ${runtime.kind}`);
}

export async function POST({ params }: { params: { id: string } }) {
	const runtime = createRepositories(getDatabase()).providers.getRuntime(
		asProviderId(params.id)
	);
	if (!runtime) {
		return Response.json({ error: "Provider not found" }, { status: 404 });
	}
	try {
		const models = await buildProvider(runtime).listModels();
		return Response.json({ ok: true, models: models.map((model) => model.id) });
	} catch (error) {
		return Response.json({
			ok: false,
			message: error instanceof Error ? error.message : "Provider request failed"
		});
	}
}
