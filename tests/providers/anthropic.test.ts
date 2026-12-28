import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StreamEvent } from "../../src/lib/domain/types";
import { asProviderId } from "../../src/lib/domain/types";
import { createAnthropicProvider } from "../../src/lib/server/providers/anthropic";
import type { ProviderConfig } from "../../src/lib/server/providers/types";
import { frames, timedResponse } from "./timed-response";

const config: ProviderConfig = {
	id: asProviderId("test-provider"),
	name: "test",
	kind: "anthropic-compatible",
	baseUrl: "https://api.example.com/",
	apiKey: "test-key"
};

function fixture(): string {
	return readFileSync(new URL("../fixtures/anthropic-stream.txt", import.meta.url), "utf8");
}

function stubFetch(implementation: typeof fetch): void {
	vi.stubGlobal("fetch", vi.fn(implementation));
}

async function collect(stream: AsyncIterable<StreamEvent>): Promise<StreamEvent[]> {
	const events: StreamEvent[] = [];
	for await (const event of stream) {
		events.push(event);
	}
	return events;
}

beforeEach(() => {
	vi.useFakeTimers({ toFake: ["performance"] });
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("Anthropic-compatible provider", () => {
	it("lists models with api key and version headers", async () => {
		const calls: [string, RequestInit | undefined][] = [];
		stubFetch(async (input, init) => {
			calls.push([String(input), init]);
			return new Response(
				JSON.stringify({ data: [{ id: "claude-a", max_input_tokens: 200_000 }, { id: "claude-b" }] }),
				{ status: 200 }
			);
		});

		const provider = createAnthropicProvider(config);

		await expect(provider.listModels()).resolves.toEqual([
			{ id: "claude-a", contextLength: 200_000 },
			{ id: "claude-b", contextLength: null }
		]);
		expect(calls).toHaveLength(1);
		expect(calls[0]?.[0]).toBe("https://api.example.com/v1/models");
		const headers = calls[0]?.[1]?.headers as Record<string, string>;
		expect(headers["x-api-key"]).toBe("test-key");
		expect(headers["anthropic-version"]).toBe("2023-06-01");
	});

	it("throws with the status when listing models fails", async () => {
		stubFetch(async () => new Response("unavailable", { status: 500 }));
		const provider = createAnthropicProvider(config);

		await expect(provider.listModels()).rejects.toThrow(/500/);
	});

	it("streams tokens and usage from the recorded fixture", async () => {
		const calls: [string, RequestInit | undefined][] = [];
		stubFetch(async (input, init) => {
			calls.push([String(input), init]);
			return new Response(fixture(), {
				status: 200,
				headers: { "Content-Type": "text/event-stream" }
			});
		});
		const provider = createAnthropicProvider(config);

		const events = await collect(
			provider.streamChat({
				modelId: "claude-a",
				messages: [
					{ role: "system", content: "Ignored system message" },
					{ role: "user", content: "Say hello" }
				],
				systemPrompt: "Be brief."
			})
		);

		expect(events).toEqual([
			{ type: "token", text: "Hello" },
			{ type: "token", text: ", " },
			{ type: "token", text: "world" },
			{ type: "token", text: "!" },
			{
				type: "done",
				stats: { contextTokens: 16, tokensPerSecond: null, durationMs: 0 }
			}
		]);

		expect(calls).toHaveLength(1);
		expect(calls[0]?.[0]).toBe("https://api.example.com/v1/messages");
		const body = JSON.parse(String(calls[0]?.[1]?.body)) as Record<string, unknown>;
		expect(body.model).toBe("claude-a");
		expect(body.stream).toBe(true);
		expect(body.system).toBe("Be brief.");
		expect(body.messages).toEqual([{ role: "user", content: "Say hello" }]);
	});

	it("counts thinking in the speed, the tokens, and the time", async () => {
		stubFetch(async () => {
			vi.advanceTimersByTime(300);
			return timedResponse([
				[200, frames({ type: "message_start", message: { usage: { input_tokens: 1000, output_tokens: 1 } } })],
				[500, frames({ type: "content_block_start", index: 0, content_block: { type: "thinking" } })],
				[1500, frames({ type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "Hm" } })],
				[
					1000,
					frames(
						{ type: "content_block_start", index: 1, content_block: { type: "text" } },
						{ type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "Hi" } }
					)
				],
				[1500, frames({ type: "message_delta", usage: { output_tokens: 400 } }, { type: "message_stop" })]
			]);
		});

		const events = await collect(
			createAnthropicProvider(config).streamChat({ modelId: "claude-a", messages: [] })
		);

		// 400 tokens in the 4 s since the thinking block opened. The request took 5 s.
		expect(events).toEqual([
			{ type: "token", text: "Hi" },
			{ type: "done", stats: { contextTokens: 1400, tokensPerSecond: 100, durationMs: 5000 } }
		]);
	});

	it.each([
		{
			name: "only the first event counts it as input",
			start: { input_tokens: 1000, output_tokens: 1 },
			delta: { input_tokens: 100, cache_read_input_tokens: 900, output_tokens: 50 }
		},
		{
			name: "the later event sends null for the prompt",
			start: { input_tokens: 100, cache_read_input_tokens: 700, cache_creation_input_tokens: 200 },
			delta: { input_tokens: null, cache_read_input_tokens: null, output_tokens: 50 }
		}
	])("counts the cached prefix once when $name", async ({ start, delta }) => {
		stubFetch(
			async () =>
				new Response(
					frames(
						{ type: "message_start", message: { usage: start } },
						{ type: "message_delta", usage: delta },
						{ type: "message_stop" }
					)
				)
		);

		const events = await collect(
			createAnthropicProvider(config).streamChat({ modelId: "claude-a", messages: [] })
		);

		expect(events).toEqual([
			{ type: "done", stats: { contextTokens: 1050, tokensPerSecond: null, durationMs: 0 } }
		]);
	});

	it("reports only the time when the provider sends no usage", async () => {
		stubFetch(async () =>
			timedResponse([
				[100, frames({ type: "content_block_start", index: 0, content_block: { type: "text" } })],
				[900, frames({ type: "message_stop" })]
			])
		);

		const events = await collect(
			createAnthropicProvider(config).streamChat({ modelId: "claude-a", messages: [] })
		);

		expect(events).toEqual([
			{ type: "done", stats: { contextTokens: null, tokensPerSecond: null, durationMs: 1000 } }
		]);
	});

	it("yields an error event on HTTP 500", async () => {
		stubFetch(async () => new Response("boom", { status: 500 }));
		const provider = createAnthropicProvider(config);

		const events = await collect(
			provider.streamChat({ modelId: "claude-a", messages: [] })
		);

		expect(events).toHaveLength(1);
		expect(events[0]).toMatchObject({ type: "error" });
		expect((events[0] as { message: string }).message).toContain("500");
	});

	it("yields an error event on malformed JSON", async () => {
		stubFetch(
			async () =>
				new Response("event: content_block_delta\ndata: {not json}\n", {
					status: 200,
					headers: { "Content-Type": "text/event-stream" }
				})
		);
		const provider = createAnthropicProvider(config);

		const events = await collect(
			provider.streamChat({ modelId: "claude-a", messages: [] })
		);

		expect(events).toEqual([{ type: "error", message: expect.any(String) }]);
	});

	it("yields an error event on an error event", async () => {
		stubFetch(
			async () =>
				new Response(
					'event: error\ndata: {"type":"error","error":{"type":"api_error","message":"overloaded"}}\n',
					{
						status: 200,
						headers: { "Content-Type": "text/event-stream" }
					}
				)
		);
		const provider = createAnthropicProvider(config);

		const events = await collect(
			provider.streamChat({ modelId: "claude-a", messages: [] })
		);

		expect(events).toEqual([{ type: "error", message: "overloaded" }]);
	});

	it("ends silently when the signal is aborted", async () => {
		const controller = new AbortController();
		controller.abort();
		stubFetch(async (_input, init) => {
			if ((init?.signal as AbortSignal | undefined)?.aborted) {
				throw new DOMException("aborted", "AbortError");
			}
			return new Response(fixture(), { status: 200 });
		});
		const provider = createAnthropicProvider(config);

		const events = await collect(
			provider.streamChat({
				modelId: "claude-a",
				messages: [],
				signal: controller.signal
			})
		);

		expect(events).toEqual([]);
	});
});
