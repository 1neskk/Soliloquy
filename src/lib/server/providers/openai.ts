import type { StreamEvent, Usage } from "../../domain/types";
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

function toUsage(value: unknown): Usage | null {
	if (typeof value !== "object" || value === null) {
		return null;
	}
	const usage = value as Record<string, unknown>;
	if (
		typeof usage.prompt_tokens !== "number" ||
		typeof usage.completion_tokens !== "number" ||
		typeof usage.total_tokens !== "number"
	) {
		return null;
	}
	return {
		promptTokens: usage.prompt_tokens,
		completionTokens: usage.completion_tokens,
		totalTokens: usage.total_tokens
	};
}

export function createOpenAiProvider(
	config: ProviderConfig,
	fetchFn: typeof fetch = fetch
): ChatProvider {
	const baseUrl = config.baseUrl.replace(/\/+$/, "");

	const authHeaders = (): Record<string, string> =>
		config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {};

	return {
		async listModels(): Promise<string[]> {
			const response = await fetchFn(`${baseUrl}/models`, {
				headers: authHeaders()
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
			const messages = [
				...(request.systemPrompt ? [{ role: "system" as const, content: request.systemPrompt }] : []),
				...request.messages
			];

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

			const handleLine = function* (line: string): Generator<StreamEvent, boolean> {
				const trimmed = line.replace(/\r$/, "");
				if (!trimmed.startsWith("data:")) {
					return false;
				}
				const payload = trimmed.slice(5).trim();
				if (payload === "[DONE]") {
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
				if (typeof delta?.content === "string" && delta.content !== "") {
					yield { type: "token", text: delta.content };
				}
				const usage = toUsage(record.usage);
				if (usage) {
					yield { type: "done", usage };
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
