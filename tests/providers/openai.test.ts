import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { asProviderId } from "../../src/lib/domain/types";
import { createOpenAiProvider } from "../../src/lib/server/providers/openai";
import type { ChatRequest, ProviderConfig, ProviderEvent } from "../../src/lib/server/providers/types";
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

async function collect(stream: AsyncIterable<ProviderEvent>): Promise<ProviderEvent[]> {
	const events: ProviderEvent[] = [];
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

describe("OpenAI-compatible tool calls", () => {
	const tool = { name: "search", description: "Finds text", inputSchema: { type: "object" } };
	const usage = { completion_tokens: 4, total_tokens: 16 };

	const calls = (...pieces: object[]) => ({ choices: [{ delta: { tool_calls: pieces } }] });

	async function eventsFor(...payloads: unknown[]): Promise<ProviderEvent[]> {
		stubFetch(async () => new Response(frames(...payloads)));
		return collect(
			createOpenAiProvider(config).streamChat({ modelId: "model-a", messages: [], tools: [tool] })
		);
	}

	async function requestBody(request: Partial<ChatRequest>): Promise<Record<string, unknown>> {
		let body = "";
		stubFetch(async (_input, init) => {
			body = String(init?.body);
			return new Response("data: [DONE]\n\n");
		});
		await collect(
			createOpenAiProvider(config).streamChat({ modelId: "model-a", messages: [], ...request })
		);
		return JSON.parse(body) as Record<string, unknown>;
	}

	it("joins two parallel calls from interleaved chunks and reports them right before done", async () => {
		const events = await eventsFor(
			{ choices: [{ delta: { content: "Let me look." } }] },
			calls({ index: 0, id: "a", type: "function", function: { name: "search", arguments: "" } }),
			calls({ index: 0, function: { arguments: '{"query":' } }),
			calls({ index: 1, id: "b", type: "function", function: { name: "read", arguments: '{"part"' } }),
			calls(
				{ index: 0, function: { arguments: '"pets"}' } },
				{ index: 1, function: { arguments: ":2}" } }
			),
			{ choices: [{ delta: {}, finish_reason: "tool_calls" }] },
			{ choices: [], usage }
		);

		expect(events).toEqual([
			{ type: "token", text: "Let me look." },
			{
				type: "tool_calls",
				calls: [
					{ id: "a", name: "search", arguments: '{"query":"pets"}' },
					{ id: "b", name: "read", arguments: '{"part":2}' }
				],
				echo: {}
			},
			{ type: "done", stats: expect.objectContaining({ contextTokens: 16 }) }
		]);
	});

	it.each([
		{
			name: "there is no index",
			pieces: [
				{ id: "a", function: { name: "search", arguments: "{" } },
				{ function: { arguments: "}" } },
				{ id: "b", function: { name: "read", arguments: "[]" } }
			],
			ids: ["a", "b"]
		},
		{
			name: "there is no id",
			pieces: [
				{ index: 0, function: { name: "search", arguments: "{" } },
				{ index: 1, function: { name: "read", arguments: "[]" } },
				{ index: 0, function: { arguments: "}" } }
			],
			ids: [expect.stringMatching(/.{8,}/), expect.stringMatching(/.{8,}/)]
		},
		{
			name: "there is neither",
			pieces: [
				{ function: { name: "search", arguments: "{" } },
				{ function: { arguments: "}" } },
				{ function: { name: "read", arguments: "[]" } }
			],
			ids: [expect.stringMatching(/.{8,}/), expect.stringMatching(/.{8,}/)]
		},
		{
			name: "every call has index 0",
			pieces: [
				{ index: 0, id: "a", function: { name: "search", arguments: "{" } },
				{ index: 0, function: { arguments: "}" } },
				{ index: 0, id: "b", function: { name: "read", arguments: "[]" } }
			],
			ids: ["a", "b"]
		},
		{
			name: "every chunk has another id",
			pieces: [
				{ index: 0, id: "a", function: { name: "search", arguments: "{" } },
				{ index: 0, id: "x", function: { arguments: "}" } },
				{ index: 1, id: "b", function: { name: "read", arguments: "[]" } }
			],
			ids: ["a", "b"]
		}
	])("keeps two calls apart when $name", async ({ pieces, ids }) => {
		const events = await eventsFor(...pieces.map((piece) => calls(piece)), { choices: [], usage });

		const event = events[0] as Extract<ProviderEvent, { type: "tool_calls" }>;
		expect(event.calls).toEqual([
			{ id: ids[0], name: "search", arguments: "{}" },
			{ id: ids[1], name: "read", arguments: "[]" }
		]);
		expect(event.calls[0]!.id).not.toBe(event.calls[1]!.id);
	});

	it("delivers the calls once when the stream ends without usage, and without any end marker", async () => {
		const piece = calls({ index: 0, id: "a", function: { name: "search", arguments: "{}" } });
		const call = {
			type: "tool_calls",
			calls: [{ id: "a", name: "search", arguments: "{}" }],
			echo: {}
		};

		expect(await eventsFor(piece)).toEqual([call]);

		stubFetch(async () => new Response(`${frames(piece)}data: [DONE]\n\n`));
		const events = await collect(
			createOpenAiProvider(config).streamChat({ modelId: "model-a", messages: [] })
		);
		expect(events).toEqual([call, { type: "done", stats: expect.anything() }]);
	});

	it("describes the tools, and sends no tools key without tools", async () => {
		expect((await requestBody({ tools: [tool] })).tools).toEqual([
			{
				type: "function",
				function: { name: "search", description: "Finds text", parameters: { type: "object" } }
			}
		]);
		expect(await requestBody({})).not.toHaveProperty("tools");
		expect(await requestBody({ tools: [] })).not.toHaveProperty("tools");
	});

	it("sends a turn with calls back as the server expects it", async () => {
		const body = await requestBody({
			messages: [
				{ role: "user", content: "Pets?" },
				{
					role: "assistant",
					content: "Let me look.",
					calls: [
						{ id: "a", name: "search", arguments: '{"query": "pets"}', result: { ok: true, text: "One cat." } },
						{ id: "b", name: "read", arguments: '{"part', result: { ok: false, text: "Not JSON." } }
					]
				},
				{
					role: "assistant",
					content: "\n",
					calls: [{ id: "c", name: "search", arguments: "{}", result: { ok: true, text: "" } }]
				}
			]
		});

		expect(body.messages).toEqual([
			{ role: "user", content: "Pets?" },
			{
				role: "assistant",
				content: "Let me look.",
				tool_calls: [
					{ id: "a", type: "function", function: { name: "search", arguments: '{"query": "pets"}' } },
					{ id: "b", type: "function", function: { name: "read", arguments: "{}" } }
				]
			},
			{ role: "tool", tool_call_id: "a", content: "One cat." },
			{ role: "tool", tool_call_id: "b", content: "Not JSON." },
			{
				role: "assistant",
				content: null,
				tool_calls: [{ id: "c", type: "function", function: { name: "search", arguments: "{}" } }]
			},
			{ role: "tool", tool_call_id: "c", content: "" }
		]);
	});

	it.each([
		{
			name: "reasoning_details only, with their pieces joined",
			deltas: [
				{ reasoning: "Hm", reasoning_details: [{ type: "reasoning.text", text: "Hm", format: "f1", index: 0 }] },
				{ reasoning: ", ok", reasoning_details: [{ type: "reasoning.text", text: ", ok", index: 0 }] },
				{ reasoning_details: [{ type: "reasoning.text", text: "", signature: "sig", id: null, index: 0 }] },
				{ reasoning_details: [{ type: "reasoning.encrypted", data: "AA", id: "r1", index: 0 }] },
				{ reasoning_details: [{ type: "reasoning.encrypted", data: "BB", id: "r1", index: 0 }] },
				{ reasoning_details: [{ type: "reasoning.encrypted", data: "CC", id: "r2", index: 0 }] },
				{ reasoning_details: [{ type: "reasoning.summary", summary: "S1", index: 1 }] },
				{ reasoning_details: [{ type: "reasoning.summary", summary: "S2", index: 1 }] }
			],
			expected: {
				reasoning_details: [
					{ type: "reasoning.text", text: "Hm, ok", format: "f1", signature: "sig", index: 0 },
					{ type: "reasoning.encrypted", data: "AABB", id: "r1", index: 0 },
					{ type: "reasoning.encrypted", data: "CC", id: "r2", index: 0 },
					{ type: "reasoning.summary", summary: "S1S2", index: 1 }
				]
			}
		},
		{
			name: "reasoning_content",
			deltas: [{ reasoning_content: "Hm" }, { reasoning_content: ", ok" }],
			expected: { reasoning_content: "Hm, ok" }
		},
		{
			name: "reasoning",
			deltas: [{ reasoning: "Hm" }, { reasoning: ", ok" }],
			expected: { reasoning: "Hm, ok" }
		}
	])("returns $name", async ({ deltas, expected }) => {
		const events = await eventsFor(
			...deltas.map((delta) => ({ choices: [{ delta }] })),
			calls({ index: 0, id: "a", function: { name: "search", arguments: "{}" } }),
			{ choices: [], usage }
		);
		const { calls: requested, echo } = events[0] as Extract<ProviderEvent, { type: "tool_calls" }>;

		const body = await requestBody({
			messages: [
				{
					role: "assistant",
					content: "",
					calls: requested.map((call) => ({ ...call, result: { ok: true, text: "One cat." } })),
					echo
				}
			]
		});

		expect((body.messages as unknown[])[0]).toEqual({
			role: "assistant",
			content: null,
			...expected,
			tool_calls: [{ id: "a", type: "function", function: { name: "search", arguments: "{}" } }]
		});
	});

	it.each([
		[400, true],
		[404, true],
		[422, true],
		[401, undefined],
		[429, undefined],
		[500, undefined]
	])("marks status %i as rejected: %s", async (status, rejected) => {
		stubFetch(async () => new Response("no", { status }));
		const [event] = await collect(
			createOpenAiProvider(config).streamChat({ modelId: "model-a", messages: [] })
		);
		expect(event).toMatchObject({ type: "error" });
		expect((event as { rejected?: true }).rejected).toBe(rejected);
	});
});
