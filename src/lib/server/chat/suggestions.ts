import type { Conversation, ModelRef, ProviderId } from "../../domain/types";
import type { Repositories } from "../db/repositories";
import type { ChatProvider } from "../providers/types";
import { askModel } from "./ask";

const SUGGESTIONS_PROMPT =
	"The user's message lists what they recently asked an AI assistant, newest first. Those questions are already answered. Write exactly three new prompts for them to send next, however long the list is. Prompts 1 and 2: pick two different topics from the list and ask what a curious person would want to know after getting that answer. If the list has only one topic, ask two different questions about it. Prompt 3: a fun or useful question on a subject that is not in the list. Leave out personal or sensitive subjects. Write each prompt as the user would type it, in at most ten words, in the language of the list. Reply with three lines, one prompt per line, without numbers or labels.";

const PROMPT_COUNT = 3;
const MAX_PROMPT_LENGTH = 100;
const MAX_TITLES = 20;
// Bounds how long the call can hold a local server that takes one request at a time.
const TIMEOUT_MS = 30_000;

function parsePrompts(reply: string): string[] {
	const prompts = reply
		.split("\n")
		.map((line) =>
			line
				.trim()
				.replace(/^(?:[-*•]|\d+[.)])\s+/, "")
				.replace(/^["'“”*]+([^"'“”*].*?)?["'“”*]+$/, "$1")
				.trim()
		)
		.filter((line) => line !== "" && !line.startsWith("```"))
		// A model may put its reasoning or an introduction first.
		.slice(-PROMPT_COUNT);
	if (
		new Set(prompts).size !== PROMPT_COUNT ||
		prompts.some((prompt) => prompt.length > MAX_PROMPT_LENGTH)
	) {
		throw new Error("The model did not return three different short prompts");
	}
	return prompts;
}

/** Only the provider a chat started with may see its title. */
function chatsAllowedFor(providerId: ProviderId, conversations: Conversation[]): Conversation[] {
	return conversations.filter((conversation) => conversation.model.providerId === providerId);
}

/** One line per title. */
function titleList(chats: Conversation[]): string {
	return chats
		.slice(0, MAX_TITLES)
		.map((chat) => chat.title.replace(/\s+/g, " "))
		.join("\n");
}

function newestCreation(chats: Conversation[]): string {
	return chats.map((chat) => chat.createdAt).reduce((a, b) => (a > b ? a : b));
}

/**
 * Ask a model for new prompt suggestions if a chat with its provider was created
 * since the last attempt, or if a delete removed the set. Never rejects. A failed
 * attempt keeps the stored set, and the next new chat starts another one.
 */
export async function refreshSuggestions(input: {
	repositories: Repositories;
	provider: ChatProvider;
	model: ModelRef;
}): Promise<void> {
	const { repositories, provider, model } = input;
	try {
		const chats = chatsAllowedFor(model.providerId, repositories.conversations.list());
		if (chats.length === 0) return;

		const claim = repositories.suggestions.claim(newestCreation(chats));
		if (claim === null) return;

		const reply = await askModel({
			provider,
			modelId: model.modelId,
			systemPrompt: SUGGESTIONS_PROMPT,
			content: titleList(chats),
			signal: AbortSignal.timeout(TIMEOUT_MS)
		});
		repositories.suggestions.save(claim, parsePrompts(reply));
	} catch (error) {
		console.warn(
			"Could not refresh the prompt suggestions:",
			error instanceof Error ? error.message : error
		);
	}
}
