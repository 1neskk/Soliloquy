import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StreamEvent } from "../../src/lib/domain/types";
import { asProviderId } from "../../src/lib/domain/types";
import { createOpenAiProvider } from "../../src/lib/server/providers/openai";
import type { ProviderConfig } from "../../src/lib/server/providers/types";
import { frames, timedResponse } from "./timed-response";

const config: ProviderConfig = {
	id: asProviderId("test-provider"),
	name: "test",
	kind: "openai-compatible",
	baseUrl: "http://localhost:1234/v1/",
	apiKey: "test-key"
};

function fixture(): string {
	return readFileSync(new URL("../fixtures/openai-stream.txt", import.meta.url), "utf8");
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

describe("OpenAI-compatible provider", () => {
	it("lists models with an authorization header", async () => {
		const calls: [string, RequestInit | undefined][] = [];
		stubFetch(async (input, init) => {
			calls.push([String(input), init]);
			return new Response(
				JSON.stringify({
					data: [
						{ id: "model-a", context_length: 262_144 },
						{ id: "model-b", context_length: 0 }
					]
				}),
				{ status: 200 }
			);
		});

		const provider = createOpenAiProvider(config);

		await expect(provider.listModels()).resolves.toEqual([
			{ id: "model-a", contextLength: 262_144 },
			{ id: "model-b", contextLength: null }
		]);
		expect(calls).toHaveLength(1);
		expect(calls[0]?.[0]).toBe("http://localhost:1234/v1/models");
		expect((calls[0]?.[1]?.headers as Record<string, string>).Authorization).toBe(
			"Bearer test-key"
		);
	});

	it("throws with the status when listing models fails", async () => {
		stubFetch(async () => new Response("unavailable", { status: 500 }));
		const provider = createOpenAiProvider(config);

		await expect(provider.listModels()).rejects.toThrow(/500/);
	});

	it("throws when the models response is malformed", async () => {
		stubFetch(async () => new Response(JSON.stringify({ models: [] }), { status: 200 }));
		const provider = createOpenAiProvider(config);

		await expect(provider.listModels()).rejects.toThrow();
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
		const provider = createOpenAiProvider(config);

		const events = await collect(
			provider.streamChat({
				modelId: "model-a",
				messages: [{ role: "user", content: "Say hello" }],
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
		expect(calls[0]?.[0]).toBe("http://localhost:1234/v1/chat/completions");
		const body = JSON.parse(String(calls[0]?.[1]?.body)) as Record<string, unknown>;
		expect(body.model).toBe("model-a");
		expect(body.stream).toBe(true);
		expect(body.stream_options).toEqual({ include_usage: true });
		expect(body.messages).toEqual([
			{ role: "system", content: "Be brief." },
			{ role: "user", content: "Say hello" }
		]);
	});

	it.each(["reasoning_content", "reasoning"])(
		"starts the speed clock at streamed %s and counts its tokens",
		async (field) => {
			stubFetch(async () => {
				vi.advanceTimersByTime(300);
				return timedResponse([
					[200, frames({ choices: [{ delta: { role: "assistant", content: "", [field]: null } }] })],
					[500, frames({ choices: [{ delta: { [field]: "Hm" } }] })],
					[3000, frames({ choices: [{ delta: { content: "Hi" } }] })],
					[
						1000,
						frames({
							choices: [],
							usage: {
								prompt_tokens: 1000,
								completion_tokens: 400,
								total_tokens: 1400,
								completion_tokens_details: { reasoning_tokens: 350 }
							}
						})
					]
				]);
			});

			const events = await collect(
				createOpenAiProvider(config).streamChat({ modelId: "model-a", messages: [] })
			);

			// 400 tokens in the 4 s since the reasoning started. The request took 5 s.
			expect(events).toEqual([
				{ type: "token", text: "Hi" },
				{ type: "done", stats: { contextTokens: 1400, tokensPerSecond: 100, durationMs: 5000 } }
			]);
		}
	);

	it("leaves hidden reasoning out of the speed but not out of the context", async () => {
		stubFetch(async () =>
			timedResponse([
				[3000, frames({ choices: [{ delta: { content: "Hi" } }] })],
				[
					2000,
					frames({
						choices: [],
						usage: {
							prompt_tokens: 1000,
							completion_tokens: 400,
							total_tokens: 1400,
							completion_tokens_details: { reasoning_tokens: 300 }
						}
					})
				]
			])
		);

		const events = await collect(
			createOpenAiProvider(config).streamChat({ modelId: "model-a", messages: [] })
		);

		// 100 visible tokens in 2 s.
		expect(events.at(-1)).toEqual({
			type: "done",
			stats: { contextTokens: 1400, tokensPerSecond: 50, durationMs: 5000 }
		});
	});

	it("has no speed when hidden reasoning is counted outside the completion", async () => {
		stubFetch(async () =>
			timedResponse([
				[3000, frames({ choices: [{ delta: { content: "Hi" } }] })],
				[
					2000,
					frames({
						choices: [],
						usage: {
							completion_tokens: 100,
							total_tokens: 1400,
							completion_tokens_details: { reasoning_tokens: 300 }
						}
					})
				]
			])
		);

		const events = await collect(
			createOpenAiProvider(config).streamChat({ modelId: "model-a", messages: [] })
		);

		expect(events.at(-1)).toEqual({
			type: "done",
			stats: { contextTokens: 1400, tokensPerSecond: null, durationMs: 5000 }
		});
	});

	it("has no speed for a reply that arrives in one burst", async () => {
		stubFetch(async () =>
			timedResponse([
				[5000, frames({ choices: [{ delta: { content: "Hello" } }] })],
				[
					99,
					frames({
						choices: [],
						usage: { prompt_tokens: 10, completion_tokens: 400, total_tokens: 410 }
					})
				]
			])
		);

		const events = await collect(
			createOpenAiProvider(config).streamChat({ modelId: "model-a", messages: [] })
		);

		expect(events.at(-1)).toEqual({
			type: "done",
			stats: { contextTokens: 410, tokensPerSecond: null, durationMs: 5099 }
		});
	});

	it("reports the time when [DONE] comes without usage", async () => {
		stubFetch(async () =>
			timedResponse([
				[1000, frames({ choices: [{ delta: { content: "Hi" } }] })],
				[500, "data: [DONE]\n\n"]
			])
		);

		const events = await collect(
			createOpenAiProvider(config).streamChat({ modelId: "model-a", messages: [] })
		);

		expect(events).toEqual([
			{ type: "token", text: "Hi" },
			{ type: "done", stats: { contextTokens: null, tokensPerSecond: null, durationMs: 1500 } }
		]);
	});

	it("yields an error event on HTTP 500", async () => {
		stubFetch(async () => new Response("boom", { status: 500 }));
		const provider = createOpenAiProvider(config);

		const events = await collect(
			provider.streamChat({ modelId: "model-a", messages: [] })
		);

		expect(events).toHaveLength(1);
		expect(events[0]).toMatchObject({ type: "error" });
		expect((events[0] as { message: string }).message).toContain("500");
	});

	it("yields an error event on malformed JSON", async () => {
		stubFetch(
			async () =>
				new Response('data: {not json}\n\ndata: [DONE]\n', {
					status: 200,
					headers: { "Content-Type": "text/event-stream" }
				})
		);
		const provider = createOpenAiProvider(config);

		const events = await collect(
			provider.streamChat({ modelId: "model-a", messages: [] })
		);

		expect(events).toEqual([{ type: "error", message: expect.any(String) }]);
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
		const provider = createOpenAiProvider(config);

		const events = await collect(
			provider.streamChat({
				modelId: "model-a",
				messages: [],
				signal: controller.signal
			})
		);

		expect(events).toEqual([]);
	});
});
