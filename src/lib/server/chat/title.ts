import { MAX_TITLE_LENGTH } from "../../chat/types";
import type { Message } from "../../domain/types";
import type { ChatProvider } from "../providers/types";

const TITLE_PROMPT =
	"Write a title for the conversation in the user's message. Do not answer the conversation. Use at most six words, in the language of the conversation. Reply with the title only, without quotes or a final period.";

// A title needs the gist, so a long chat does not cost a full read.
const MAX_MESSAGE_CHARS = 1000;
const MAX_TRANSCRIPT_CHARS = 6000;

/**
 * Ask a model for a title. Saves nothing. Throws when the provider fails, the
 * signal aborts, or the reply has no text.
 */
export async function suggestTitle(input: {
	provider: ChatProvider;
	modelId: string;
	messages: Message[];
	signal: AbortSignal;
}): Promise<string> {
	const transcript = input.messages
		.map((message) => `${message.role}: ${message.content.slice(0, MAX_MESSAGE_CHARS)}`)
		.join("\n\n")
		.slice(0, MAX_TRANSCRIPT_CHARS);

	let reply = "";
	for await (const event of input.provider.streamChat({
		modelId: input.modelId,
		systemPrompt: TITLE_PROMPT,
		messages: [{ role: "user", content: transcript }],
		signal: input.signal
	})) {
		if (event.type === "error") throw new Error(event.message);
		if (event.type === "token") reply += event.text;
	}
	// Adapters end quietly on abort, so a timeout would otherwise look like an empty reply.
	if (input.signal.aborted) throw new Error("The model took too long");

	const title = reply
		.trim()
		.split("\n")[0]
		.replace(/^["'“”*#\s]+|["'“”*\s]+$/g, "")
		.slice(0, MAX_TITLE_LENGTH);
	if (!title) throw new Error("The model returned no title");
	return title;
}
