import type { ModelInfo, StreamEvent } from "../../domain/types";
import { startMeter } from "./meter";
import { parseModels } from "./models";
import type { ChatProvider, ChatRequest, ProviderConfig } from "./types";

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

		async *streamChat(request: ChatRequest): AsyncIterable<StreamEvent> {
			const messages = [
				...(request.systemPrompt ? [{ role: "system" as const, content: request.systemPrompt }] : []),
				...request.messages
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
			let reasoningStreamed = false;

			const handleLine = function* (line: string): Generator<StreamEvent, boolean> {
				const trimmed = line.replace(/\r$/, "");
				if (!trimmed.startsWith("data:")) {
					return false;
				}
				const payload = trimmed.slice(5).trim();
				if (payload === "[DONE]") {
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
				const choices = Array.isArray(record.choices) ? record.choices : [];
				const first = choices[0] as Record<string, unknown> | undefined;
				const delta = first && typeof first.delta === "object" && first.delta !== null
					? (first.delta as Record<string, unknown>)
					: undefined;
				if (isText(delta?.reasoning_content) || isText(delta?.reasoning)) {
					reasoningStreamed = true;
					meter.output();
				}
				if (isText(delta?.content)) {
					meter.output();
					yield { type: "token", text: delta.content };
				}
				const usage = toUsage(record.usage);
				if (usage) {
					// Hidden reasoning ran before the first output, outside the time the speed covers.
					const hiddenTokens = reasoningStreamed ? 0 : usage.reasoningTokens;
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
