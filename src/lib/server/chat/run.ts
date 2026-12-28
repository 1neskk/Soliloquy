import type {
	Conversation,
	MessageStatus,
	ModelRef,
	ProviderId,
	ReplyStats,
	RunState,
	StreamEvent
} from "../../domain/types";
import type { Repositories } from "../db/repositories";
import type { ChatProvider } from "../providers/types";
import { PLATFORM_PROMPT } from "./platform-prompt";

/** The part of the provider registry a run needs. The real registry satisfies this. */
export interface ProviderRegistry {
	get(id: ProviderId): ChatProvider | undefined;
}

export class UnknownProviderError extends Error {
	constructor(readonly providerId: ProviderId) {
		super(`Unknown or disabled provider: ${providerId}`);
		this.name = "UnknownProviderError";
	}
}

export interface RunChatInput {
	repositories: Repositories;
	registry: ProviderRegistry;
	conversation: Conversation;
	content: string;
	model: ModelRef;
	signal: AbortSignal;
}

/**
 * Run one chat turn. Provider lookup happens eagerly, before any row is
 * written, so a missing provider throws UnknownProviderError synchronously
 * and the caller can answer 400/404 without starting a stream.
 *
 * The returned iterable follows the RunState machine: idle, then streaming
 * against a fresh assistant placeholder, then exactly one terminal state.
 * The final assistant row is persisted exactly once, whatever the provider
 * does: a done event, an error event, a silent end on abort, or a throw.
 */
export function runChat(input: RunChatInput): AsyncIterable<StreamEvent> {
	const provider = input.registry.get(input.model.providerId);
	if (!provider) {
		throw new UnknownProviderError(input.model.providerId);
	}
	return streamRun(input, provider);
}

async function* streamRun(
	input: RunChatInput,
	provider: ChatProvider
): AsyncIterable<StreamEvent> {
	const { repositories, conversation, content, model, signal } = input;
	let state: RunState = { phase: "idle" };

	repositories.messages.append(conversation.id, {
		role: "user",
		content,
		model: null,
		status: "complete"
	});
	const placeholder = repositories.messages.append(conversation.id, {
		role: "assistant",
		content: "",
		model,
		status: "streaming"
	});
	state = { phase: "streaming", messageId: placeholder.id };

	// History is every stored user/assistant row in order, including the
	// user row just appended. The placeholder is not history yet, and
	// system rows never go to the provider: the platform prompt and the
	// conversation's systemPrompt travel on ChatRequest.systemPrompt.
	const history = repositories
		.messages.listByConversation(conversation.id)
		.filter(
			(message) =>
				message.id !== placeholder.id &&
				(message.role === "user" || message.role === "assistant")
		)
		.map((message) => ({ role: message.role, content: message.content }));

	let accumulated = "";
	const finalize = (
		status: MessageStatus,
		terminal: RunState,
		stats: ReplyStats | null = null
	): void => {
		// Only a streaming run can reach a terminal state, and only once.
		if (state.phase !== "streaming") {
			return;
		}
		state = terminal;
		repositories.messages.update(placeholder.id, {
			content: accumulated,
			status,
			stats
		});
		repositories.conversations.touch(conversation.id);
	};

	try {
		for await (const event of provider.streamChat({
			modelId: model.modelId,
			messages: history,
			systemPrompt: [PLATFORM_PROMPT, conversation.systemPrompt].filter(Boolean).join("\n\n"),
			signal
		})) {
			if (event.type === "token") {
				accumulated += event.text;
				yield event;
				continue;
			}
			if (event.type === "done") {
				finalize("complete", { phase: "done" }, event.stats);
				yield event;
				return;
			}
			finalize("error", { phase: "error", message: event.message });
			yield event;
			return;
		}
	} catch (error) {
		if (signal.aborted) {
			finalize("aborted", { phase: "aborted" });
			return;
		}
		const message = error instanceof Error ? error.message : "Provider stream failed";
		finalize("error", { phase: "error", message });
		yield { type: "error", message };
		return;
	} finally {
		// A run still streaming here ended without a terminal event: the
		// provider returned silently on abort, or the consumer abandoned the
		// generator. Adapters return silently only when the signal aborted,
		// so a silent end with a live signal is a completed stream that
		// closed without its end marker.
		if (state.phase === "streaming") {
			if (signal.aborted) {
				finalize("aborted", { phase: "aborted" });
			} else {
				finalize("complete", { phase: "done" });
			}
		}
	}
}
