import { randomUUID } from "node:crypto";
import { parseArguments } from "../../chat/tool-calls";
import type { ModelInfo, ToolRequest } from "../../domain/types";
import { startMeter } from "./meter";
import { parseModels } from "./models";
import type { ChatMessage, ChatProvider, ChatRequest, ProviderConfig, ProviderEvent } from "./types";
import { failedRequest } from "./wire";

interface Usage {
	totalTokens: number;
	completionTokens: number;
	/** The part of the completion that is reasoning. */
	reasoningTokens: number;
}

function toUsage(value: unknown): Usage | null {
	if (typeof value !== "object" || value === null) {
		return null;
	}
	const usage = value as Record<string, unknown>;
	if (typeof usage.completion_tokens !== "number" || typeof usage.total_tokens !== "number") {
		return null;
	}
	const details = usage.completion_tokens_details as Record<string, unknown> | null | undefined;
	return {
		totalTokens: usage.total_tokens,
		completionTokens: usage.completion_tokens,
		reasoningTokens: typeof details?.reasoning_tokens === "number" ? details.reasoning_tokens : 0
	};
}

function isText(value: unknown): value is string {
	return typeof value === "string" && value !== "";
}

function toRecord(value: unknown): Record<string, unknown> {
	return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function toList(value: unknown): Record<string, unknown>[] {
	return Array.isArray(value) ? value.map(toRecord) : [];
}

interface PartialCall extends ToolRequest {
	index: unknown;
}

/**
 * Adds one streamed piece to the call it belongs to. Some servers leave out the index or the id.
 * Others send index 0 for every call, so a name with a new id starts a call too.
 */
function addCallPiece(calls: PartialCall[], piece: Record<string, unknown>): void {
	const fn = toRecord(piece.function);
	const id = isText(piece.id) ? piece.id : "";
	const name = isText(fn.name) ? fn.name : "";
	const hasIndex = typeof piece.index === "number";
	let call = hasIndex ? calls.findLast((entry) => entry.index === piece.index) : calls.at(-1);
	if (!call || (name && (id && call.id ? id !== call.id : !hasIndex))) {
		call = { index: piece.index, id: "", name: "", arguments: "" };
		calls.push(call);
	}
	call.id ||= id;
	call.name ||= name;
	if (isText(fn.arguments)) call.arguments += fn.arguments;
}

/** What the server streamed as reasoning, under the names it used. It wants this back with the results. */
interface Reasoning {
	reasoning_details?: Record<string, unknown>[];
	reasoning_content?: string;
	reasoning?: string;
}

function addReasoning(reasoning: Reasoning, delta: Record<string, unknown>): void {
	for (const field of ["reasoning_content", "reasoning"] as const) {
		const text = delta[field];
		if (isText(text)) reasoning[field] = (reasoning[field] ?? "") + text;
	}
	for (const piece of toList(delta.reasoning_details)) {
		addDetail((reasoning.reasoning_details ??= []), piece);
	}
}

/** Pieces with the same index and type are one detail. Its text grows, the other fields stay. */
function addDetail(details: Record<string, unknown>[], piece: Record<string, unknown>): void {
	const detail = details.findLast(
		(entry) =>
			entry.index === piece.index &&
			entry.type === piece.type &&
			(!entry.id || !piece.id || entry.id === piece.id)
	);
	if (!detail) {
		details.push({ ...piece });
		return;
	}
	for (const [field, value] of Object.entries(piece)) {
		if (value === null || value === "") continue;
		const grows = ["text", "summary", "data"].includes(field) && isText(detail[field]);
		detail[field] = grows ? `${detail[field]}${value}` : value;
	}
}

function toWire(message: ChatMessage): Record<string, unknown>[] {
	if (message.role === "user" || !message.calls) {
		return [{ role: message.role, content: message.content }];
	}
	const reasoning = (message.echo ?? {}) as Reasoning;
	return [
		{
			role: "assistant",
			content: message.content.trim() ? message.content : null,
			...(reasoning.reasoning_details
				? { reasoning_details: reasoning.reasoning_details }
				: reasoning),
			tool_calls: message.calls.map((call) => ({
				id: call.id,
				type: "function",
				function: {
					name: call.name,
					// Servers refuse broken JSON when it comes back.
					arguments: parseArguments(call.arguments) ? call.arguments : "{}"
				}
			}))
		},
		...message.calls.map((call) => ({
			role: "tool",
			tool_call_id: call.id,
			content: call.result.text
		}))
	];
}

export function createOpenAiProvider(
	config: ProviderConfig,
	fetchFn: typeof fetch = fetch
): ChatProvider {
	const baseUrl = config.baseUrl.replace(/\/+$/, "");

	const authHeaders = (): Record<string, string> =>
		config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {};

	return {
		async listModels(): Promise<ModelInfo[]> {
			const response = await fetchFn(`${baseUrl}/models`, {
				headers: authHeaders()
			});
			if (!response.ok) {
				const body = await response.text().catch(() => "");
				throw new Error(
					`Provider request failed with status ${response.status}: ${body.slice(0, 200)}`
				);
			}
			return parseModels(await response.text());
		},

		async *streamChat(request: ChatRequest): AsyncIterable<ProviderEvent> {
			const messages = [
				...(request.systemPrompt ? [{ role: "system", content: request.systemPrompt }] : []),
				...request.messages.flatMap(toWire)
			];

			const meter = startMeter();
			let response: Response;
			try {
				response = await fetchFn(`${baseUrl}/chat/completions`, {
					method: "POST",
					headers: { "Content-Type": "application/json", ...authHeaders() },
					body: JSON.stringify({
						model: request.modelId,
						messages,
						...(request.tools?.length
							? {
									tools: request.tools.map(({ name, description, inputSchema }) => ({
										type: "function",
										function: { name, description, parameters: inputSchema }
									}))
								}
							: {}),
						stream: true,
						stream_options: { include_usage: true }
					}),
					signal: request.signal
				});
			} catch (error) {
				if (request.signal?.aborted) {
					return;
				}
				yield {
					type: "error",
					message: error instanceof Error ? error.message : "Provider request failed"
				};
				return;
			}

			if (!response.ok) {
				yield await failedRequest(response);
				return;
			}
			if (!response.body) {
				yield { type: "error", message: "Provider returned no response body" };
				return;
			}

			const reader = response.body.getReader();
			const decoder = new TextDecoder();
			let buffer = "";
			let stopped = false;
			let reasoningStreamed = false;
			const calls: PartialCall[] = [];
			const reasoning: Reasoning = {};

			const requestedCalls = function* (): Generator<ProviderEvent> {
				if (calls.length === 0) return;
				yield {
					type: "tool_calls",
					calls: calls.map((call) => ({
						id: call.id || randomUUID(),
						name: call.name,
						arguments: call.arguments
					})),
					echo: reasoning
				};
			};

			const handleLine = function* (line: string): Generator<ProviderEvent, boolean> {
				const trimmed = line.replace(/\r$/, "");
				if (!trimmed.startsWith("data:")) {
					return false;
				}
				const payload = trimmed.slice(5).trim();
				if (payload === "[DONE]") {
					yield* requestedCalls();
					yield { type: "done", stats: meter.read({ contextTokens: null, outputTokens: null }) };
					return true;
				}
				let chunk: unknown;
				try {
					chunk = JSON.parse(payload);
				} catch {
					yield { type: "error", message: "Malformed provider stream: invalid JSON" };
					return true;
				}
				if (typeof chunk !== "object" || chunk === null) {
					yield { type: "error", message: "Malformed provider stream: expected an object" };
					return true;
				}
				const record = chunk as Record<string, unknown>;
				const delta = toRecord(toList(record.choices)[0]?.delta);
				addReasoning(reasoning, delta);
				if (isText(delta.reasoning_content) || isText(delta.reasoning)) {
					reasoningStreamed = true;
					meter.output();
				}
				if (isText(delta.content)) {
					meter.output();
					yield { type: "token", text: delta.content };
				}
				for (const piece of toList(delta.tool_calls)) {
					meter.output();
					addCallPiece(calls, piece);
				}
				const usage = toUsage(record.usage);
				if (usage) {
					// Hidden reasoning ran before the first output, outside the time the speed covers.
					const hiddenTokens = reasoningStreamed ? 0 : usage.reasoningTokens;
					yield* requestedCalls();
					yield {
						type: "done",
						stats: meter.read({
							contextTokens: usage.totalTokens,
							outputTokens: usage.completionTokens - hiddenTokens
						})
					};
					return true;
				}
				return false;
			};

			const processBuffer = function* (final: boolean): Generator<ProviderEvent, boolean> {
				while (!stopped) {
					const newline = buffer.indexOf("\n");
					if (newline === -1) {
						if (!final) {
							return false;
						}
						const line = buffer;
						buffer = "";
						if (line !== "") {
							stopped = yield* handleLine(line);
						}
						return stopped;
					}
					const line = buffer.slice(0, newline);
					buffer = buffer.slice(newline + 1);
					stopped = yield* handleLine(line);
				}
				return stopped;
			};

			try {
				while (!stopped) {
					if (request.signal?.aborted) {
						return;
					}
					const { done, value } = await reader.read();
					if (done) {
						break;
					}
					if (value) {
						buffer += decoder.decode(value, { stream: true });
					}
					yield* processBuffer(false);
				}
				if (!stopped) {
					buffer += decoder.decode();
					yield* processBuffer(true);
				}
				// Some servers close the stream without an end marker.
				if (!stopped && !request.signal?.aborted) yield* requestedCalls();
			} catch (error) {
				if (request.signal?.aborted) {
					return;
				}
				yield {
					type: "error",
					message: error instanceof Error ? error.message : "Provider stream failed"
				};
			}
		}
	};
}
