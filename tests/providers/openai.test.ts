import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StreamEvent } from "../../src/lib/domain/types";
import { asProviderId } from "../../src/lib/domain/types";
import { createOpenAiProvider } from "../../src/lib/server/providers/openai";
import type { ProviderConfig } from "../../src/lib/server/providers/types";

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

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("OpenAI-compatible provider", () => {
	it("lists models with an authorization header", async () => {
		const calls: [string, RequestInit | undefined][] = [];
		stubFetch(async (input, init) => {
			calls.push([String(input), init]);
			return new Response(JSON.stringify({ data: [{ id: "model-a" }, { id: "model-b" }] }), {
				status: 200
			});
		});

		const provider = createOpenAiProvider(config);

		await expect(provider.listModels()).resolves.toEqual(["model-a", "model-b"]);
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
				usage: { promptTokens: 12, completionTokens: 4, totalTokens: 16 }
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
