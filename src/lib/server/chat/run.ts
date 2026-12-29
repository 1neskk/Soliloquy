import type {
	Conversation,
	MessageStatus,
	ModelRef,
	ProviderId,
	ReplyStats,
	RunState,
	StreamEvent,
	ToolCall,
	ToolResult
} from "../../domain/types";
import { aborted } from "../abort";
import type { Repositories } from "../db/repositories";
import type { AnsweredCall, ChatProvider, ProviderEvent } from "../providers/types";
import { toChatMessages } from "./history";
import { PLATFORM_PROMPT } from "./platform-prompt";
import { runTool, type Tool } from "./tools";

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
	/** What the model may call. The same set serves every request of the run. */
	tools: Tool[];
	/** The user asked for the web, so the reply shows when it has to go on without it. */
	web?: boolean;
	signal: AbortSignal;
}

/** How many times a model can ask for calls in one reply. The calls of the last time do not run. */
const MAX_TOOL_ROUNDS = 8;
const LIMIT_REACHED: ToolResult = {
	ok: false,
	text: "Tool limit reached. Answer now with what you have."
};

/**
 * Run one chat turn. Provider lookup happens eagerly, before any row is
 * written, so a missing provider throws UnknownProviderError synchronously
 * and the caller can answer 400/404 without starting a stream.
 *
 * A model that calls tools gets the results in a further request, until it
 * answers without a call. All of it is one reply and one assistant row.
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
	let tools = input.tools;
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
	const history = repositories.messages
		.listByConversation(conversation.id)
		.filter((message) => message.id !== placeholder.id);
	let messages = toChatMessages(history, tools);
	const systemPrompt = [PLATFORM_PROMPT, conversation.systemPrompt].filter(Boolean).join("\n\n");

	let accumulated = "";
	const toolCalls: ToolCall[] = [];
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
			stats,
			toolCalls
		});
		repositories.conversations.touch(conversation.id);
	};

	const startedAt = performance.now();
	try {
		rounds: for (let round = 1, requestedAt = startedAt; ; round += 1, requestedAt = performance.now()) {
			let text = "";
			let requested: Extract<ProviderEvent, { type: "tool_calls" }> | null = null;

			for await (const event of provider.streamChat({
				modelId: model.modelId,
				messages,
				systemPrompt,
				...(tools.length > 0 ? { tools } : {}),
				signal
			})) {
				if (event.type === "token") {
					// The text of two requests is one message, so the second starts a new paragraph.
					const separator =
						text === "" && accumulated !== "" && !accumulated.endsWith("\n") ? "\n\n" : "";
					text += event.text;
					accumulated += separator + event.text;
					yield { type: "token", text: separator + event.text };
				} else if (event.type === "tool_calls") {
					requested = event;
				} else if (event.type === "done") {
					if (requested) break;
					const stats = {
						...event.stats,
						durationMs: requestedAt - startedAt + event.stats.durationMs
					};
					finalize("complete", { phase: "done" }, stats);
					yield { type: "done", stats };
					return;
				} else if (event.rejected && round === 1 && tools.length > 0) {
					// Many models cannot use tools. The chat still works without them.
					tools = [];
					messages = toChatMessages(history, tools);
					if (input.web) {
						const call: ToolCall = {
							id: "refused",
							name: "search_web",
							arguments: "{}",
							at: 0,
							result: {
								ok: false,
								text: `The model's server refused the request with tools, so this reply does not use the web.\n${event.message}`
							}
						};
						toolCalls.push(call);
						yield { type: "tool_call", call };
					}
					continue rounds;
				} else {
					finalize("error", { phase: "error", message: event.message });
					yield { type: "error", message: event.message };
					return;
				}
			}

			// A silent end. The finally block decides what it means.
			if (!requested || signal.aborted) return;
			if (round > MAX_TOOL_ROUNDS) throw new Error("The model kept calling tools and gave no answer");

			const calls = requested.calls.map(
				(call): ToolCall => ({ ...call, at: accumulated.length, result: null })
			);
			toolCalls.push(...calls);
			for (const call of calls) yield { type: "tool_call", call: { ...call } };

			const answered: AnsweredCall[] = [];
			for (const call of calls) {
				// A stopped reply does not wait for a slow tool.
				const result =
					round === MAX_TOOL_ROUNDS
						? LIMIT_REACHED
						: await Promise.race([runTool(tools, call, signal), aborted(signal)]);
				call.result = result;
				answered.push({ id: call.id, name: call.name, arguments: call.arguments, result });
				yield { type: "tool_result", id: call.id, result };
			}
			messages = [
				...messages,
				{ role: "assistant", content: text, calls: answered, echo: requested.echo }
			];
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
