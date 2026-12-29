import type { ChatProvider } from "../providers/types";

/**
 * Ask a model one question outside any conversation. Saves nothing. Throws when
 * the provider fails or the signal aborts.
 */
export async function askModel(input: {
	provider: ChatProvider;
	modelId: string;
	systemPrompt: string;
	content: string;
	signal: AbortSignal;
}): Promise<string> {
	let reply = "";
	for await (const event of input.provider.streamChat({
		modelId: input.modelId,
		systemPrompt: input.systemPrompt,
		messages: [{ role: "user", content: input.content }],
		signal: input.signal
	})) {
		if (event.type === "error") throw new Error(event.message);
		if (event.type === "token") reply += event.text;
	}
	// Adapters end quietly on abort, so a timeout would otherwise look like an empty reply.
	if (input.signal.aborted) throw new Error("The model took too long");
	return reply;
}
