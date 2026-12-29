import type { ModelInfo, StreamEvent } from "../../domain/types";
import { startMeter } from "./meter";
import { parseModels } from "./models";
import type { ChatProvider, ChatRequest, ProviderConfig } from "./types";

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

		async *streamChat(request: ChatRequest): AsyncIterable<StreamEvent> {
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
						messages: request.messages.filter((message) => message.role !== "system")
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
				const body = await response.text().catch(() => "");
				yield {
					type: "error",
					message: `Provider request failed with status ${response.status}: ${body.slice(0, 200)}`
				};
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

			const handleLine = function* (line: string): Generator<StreamEvent, boolean> {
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
					return false;
				}
				if (type === "content_block_delta") {
					const delta = record.delta as Record<string, unknown> | undefined;
					if (delta?.type === "text_delta" && typeof delta.text === "string" && delta.text !== "") {
						yield { type: "token", text: delta.text };
					}
					return false;
				}
				if (type === "message_delta") {
					// Later figures win. Some servers include the cached prefix in the first
					// `input_tokens` and leave it out here, so a mix of both would count it twice.
					usage = { ...usage, ...reportedUsage(record.usage) };
					return false;
				}
				if (type === "message_stop") {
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

			const processBuffer = function* (final: boolean): Generator<StreamEvent, boolean> {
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
