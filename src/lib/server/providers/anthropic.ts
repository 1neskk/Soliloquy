import { randomUUID } from "node:crypto";
import { parseArguments } from "../../chat/tool-calls";
import type { ModelInfo, ToolRequest } from "../../domain/types";
import { startMeter } from "./meter";
import { parseModels } from "./models";
import type { ChatMessage, ChatProvider, ChatRequest, ProviderConfig, ProviderEvent } from "./types";
import { failedRequest } from "./wire";

interface Usage {
	input_tokens?: number;
	cache_read_input_tokens?: number;
	cache_creation_input_tokens?: number;
	output_tokens?: number;
}

/** The figures in one event. A null figure is left out, so it cannot erase an earlier one. */
function reportedUsage(value: unknown): Usage {
	if (typeof value !== "object" || value === null) {
		return {};
	}
	return Object.fromEntries(
		Object.entries(value).filter(([, field]) => typeof field === "number")
	);
}

/** Prompt and reply. The cached part of the prompt has its own fields, outside `input_tokens`. */
function contextTokens(usage: Usage): number | null {
	if (usage.input_tokens === undefined || usage.output_tokens === undefined) {
		return null;
	}
	return (
		usage.input_tokens +
		(usage.cache_read_input_tokens ?? 0) +
		(usage.cache_creation_input_tokens ?? 0) +
		usage.output_tokens
	);
}

/** A content block as the server sent it. */
type Block = Record<string, unknown>;

/** The API refuses text blocks without visible text. */
function isBlank(block: Block): boolean {
	return block.type === "text" && (typeof block.text !== "string" || block.text.trim() === "");
}

/** Which delta grows which field of the open block. */
const GROWING_FIELDS: Record<string, string> = {
	text_delta: "text",
	thinking_delta: "thinking",
	signature_delta: "signature"
};

function toWire(message: ChatMessage): { role: string; content: unknown }[] {
	if (message.role === "user" || !message.calls) {
		return [{ role: message.role, content: message.content }];
	}
	const blocks = (message.echo as Block[] | undefined) ?? [
		{ type: "text", text: message.content },
		...message.calls.map((call) => ({
			type: "tool_use",
			id: call.id,
			name: call.name,
			input: parseArguments(call.arguments) ?? {}
		}))
	];
	return [
		{ role: "assistant", content: blocks.filter((block) => !isBlank(block)) },
		{
			role: "user",
			content: message.calls.map((call) => ({
				type: "tool_result",
				tool_use_id: call.id,
				content: call.result.text,
				...(call.result.ok ? {} : { is_error: true })
			}))
		}
	];
}

export function createAnthropicProvider(
	config: ProviderConfig,
	fetchFn: typeof fetch = fetch
): ChatProvider {
	const baseUrl = config.baseUrl.replace(/\/+$/, "");

	const headers = (): Record<string, string> => ({
		"anthropic-version": "2023-06-01",
		...(config.apiKey ? { "x-api-key": config.apiKey } : {})
	});

	return {
		async listModels(): Promise<ModelInfo[]> {
			const response = await fetchFn(`${baseUrl}/v1/models`, {
				headers: headers()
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
			const meter = startMeter();
			let response: Response;
			try {
				response = await fetchFn(`${baseUrl}/v1/messages`, {
					method: "POST",
					headers: { "Content-Type": "application/json", ...headers() },
					body: JSON.stringify({
						model: request.modelId,
						stream: true,
						...(request.systemPrompt ? { system: request.systemPrompt } : {}),
						...(request.tools?.length
							? {
									tools: request.tools.map(({ name, description, inputSchema }) => ({
										name,
										description,
										input_schema: inputSchema
									}))
								}
							: {}),
						messages: request.messages.flatMap(toWire)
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
			let currentEvent = "";
			let usage: Usage = {};
			const blocks: Block[] = [];
			const calls: { block: Block; json: string }[] = [];

			const requestedCalls = function* (): Generator<ProviderEvent> {
				if (calls.length === 0) return;
				const requests: ToolRequest[] = [];
				for (const { block, json } of calls) {
					// Some servers send the whole input at the start and stream nothing.
					const args = json || JSON.stringify(block.input ?? {});
					block.input = parseArguments(args) ?? {};
					requests.push({ id: String(block.id), name: String(block.name), arguments: args });
				}
				yield { type: "tool_calls", calls: requests, echo: blocks };
			};

			const handleLine = function* (line: string): Generator<ProviderEvent, boolean> {
				const trimmed = line.replace(/\r$/, "");
				if (trimmed.startsWith("event:")) {
					currentEvent = trimmed.slice(6).trim();
					return false;
				}
				if (!trimmed.startsWith("data:")) {
					return false;
				}
				const payload = trimmed.slice(5).trim();
				let event: unknown;
				try {
					event = JSON.parse(payload);
				} catch {
					yield { type: "error", message: "Malformed provider stream: invalid JSON" };
					return true;
				}
				if (typeof event !== "object" || event === null) {
					yield { type: "error", message: "Malformed provider stream: expected an object" };
					return true;
				}
				const record = event as Record<string, unknown>;
				const type = typeof record.type === "string" ? record.type : currentEvent;

				if (type === "error") {
					const inner = record.error as Record<string, unknown> | undefined;
					yield {
						type: "error",
						message:
							typeof inner?.message === "string" ? inner.message : "Provider returned an error"
					};
					return true;
				}
				if (type === "message_start") {
					const message = record.message as Record<string, unknown> | undefined;
					usage = reportedUsage(message?.usage);
					return false;
				}
				if (type === "content_block_start") {
					// A thinking block opens before its text, so this is the first sign of output.
					meter.output();
					const block = { ...(record.content_block as Block | undefined) };
					blocks.push(block);
					if (block.type === "tool_use") {
						block.id ||= randomUUID();
						calls.push({ block, json: "" });
					}
					return false;
				}
				if (type === "content_block_delta") {
					const delta = record.delta as Record<string, unknown> | undefined;
					if (delta?.type === "text_delta" && typeof delta.text === "string" && delta.text !== "") {
						yield { type: "token", text: delta.text };
					}
					// Blocks come one after the other, so a delta belongs to the last one.
					const block = blocks.at(-1);
					const field = GROWING_FIELDS[String(delta?.type)];
					if (block && field) block[field] = `${block[field] ?? ""}${delta?.[field] ?? ""}`;
					const call = calls.at(-1);
					if (call && delta?.type === "input_json_delta") call.json += `${delta.partial_json ?? ""}`;
					return false;
				}
				if (type === "message_delta") {
					// Later figures win. Some servers include the cached prefix in the first
					// `input_tokens` and leave it out here, so a mix of both would count it twice.
					usage = { ...usage, ...reportedUsage(record.usage) };
					return false;
				}
				if (type === "message_stop") {
					yield* requestedCalls();
					yield {
						type: "done",
						stats: meter.read({
							contextTokens: contextTokens(usage),
							outputTokens: usage.output_tokens ?? null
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
