import type { StreamEvent } from "../../domain/types";
import type { ChatProvider, ChatRequest, ProviderConfig } from "./types";

function parseModelIds(body: string): string[] {
	let parsed: unknown;
	try {
		parsed = JSON.parse(body);
	} catch {
		throw new Error("Malformed models response: invalid JSON");
	}
	if (typeof parsed !== "object" || parsed === null || !Array.isArray((parsed as { data?: unknown }).data)) {
		throw new Error("Malformed models response: expected a data array");
	}
	const ids: string[] = [];
	for (const entry of (parsed as { data: unknown[] }).data) {
		if (typeof entry !== "object" || entry === null || typeof (entry as { id?: unknown }).id !== "string") {
			throw new Error("Malformed models response: expected string model ids");
		}
		ids.push((entry as { id: string }).id);
	}
	return ids;
}

function numberField(value: unknown, key: string): number | undefined {
	if (typeof value !== "object" || value === null) {
		return undefined;
	}
	const field = (value as Record<string, unknown>)[key];
	return typeof field === "number" ? field : undefined;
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
		async listModels(): Promise<string[]> {
			const response = await fetchFn(`${baseUrl}/v1/models`, {
				headers: headers()
			});
			if (!response.ok) {
				const body = await response.text().catch(() => "");
				throw new Error(
					`Provider request failed with status ${response.status}: ${body.slice(0, 200)}`
				);
			}
			return parseModelIds(await response.text());
		},

		async *streamChat(request: ChatRequest): AsyncIterable<StreamEvent> {
			let response: Response;
			try {
				response = await fetchFn(`${baseUrl}/v1/messages`, {
					method: "POST",
					headers: { "Content-Type": "application/json", ...headers() },
					body: JSON.stringify({
						model: request.modelId,
						max_tokens: 4096,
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
			let promptTokens: number | undefined;
			let completionTokens: number | undefined;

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
					promptTokens = numberField(message?.usage, "input_tokens") ?? promptTokens;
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
					completionTokens = numberField(record.usage, "output_tokens") ?? completionTokens;
					return false;
				}
				if (type === "message_stop") {
					if (promptTokens !== undefined || completionTokens !== undefined) {
						const prompt = promptTokens ?? 0;
						const completion = completionTokens ?? 0;
						yield {
							type: "done",
							usage: {
								promptTokens: prompt,
								completionTokens: completion,
								totalTokens: prompt + completion
							}
						};
					} else {
						yield { type: "done" };
					}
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
