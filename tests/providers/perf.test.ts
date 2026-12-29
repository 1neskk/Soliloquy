import { afterEach, describe, expect, it, vi } from "vitest";
import type { StreamEvent } from "../../src/lib/domain/types";
import { asProviderId } from "../../src/lib/domain/types";
import { createOpenAiProvider } from "../../src/lib/server/providers/openai";
import type { ProviderConfig } from "../../src/lib/server/providers/types";

const config: ProviderConfig = {
	id: asProviderId("perf-provider"),
	name: "perf",
	kind: "openai-compatible",
	baseUrl: "http://localhost:1234/v1",
	apiKey: null
};

function tokenChunks(count: number): string[] {
	const chunks: string[] = [];
	for (let index = 0; index < count; index += 1) {
		chunks.push(
			`data: {"choices":[{"index":0,"delta":{"content":"t${index}"},"finish_reason":null}]}\n\n`
		);
	}
	chunks.push(
		'data: {"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":10000,"total_tokens":10010}}\n\n'
	);
	chunks.push("data: [DONE]\n\n");
	return chunks;
}

function streamResponse(chunks: string[]): Response {
	let index = 0;
	const stream = new ReadableStream<Uint8Array>({
		async pull(controller) {
			await new Promise((resolve) => setTimeout(resolve, 0));
			if (index >= chunks.length) {
				controller.close();
				return;
			}
			const batch = chunks.slice(index, index + 100);
			index += batch.length;
			controller.enqueue(new TextEncoder().encode(batch.join("")));
		}
	});
	return new Response(stream, {
		status: 200,
		headers: { "Content-Type": "text/event-stream" }
	});
}

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("OpenAI provider stream performance", () => {
	it("streams 10,000 tokens without blocking the event loop for over 200 ms", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => streamResponse(tokenChunks(10_000)))
		);
		const provider = createOpenAiProvider(config);

		let maxGap = 0;
		let lastTick = Date.now();
		const probe = setInterval(() => {
			const now = Date.now();
			maxGap = Math.max(maxGap, now - lastTick);
			lastTick = now;
		}, 10);

		const events: StreamEvent[] = [];
		try {
			for await (const event of provider.streamChat({
				modelId: "perf-model",
				messages: [{ role: "user", content: "Generate tokens" }]
			})) {
				events.push(event);
			}
		} finally {
			clearInterval(probe);
		}

		const tokens = events.filter((event) => event.type === "token");
		expect(tokens).toHaveLength(10_000);
		expect(tokens[0]).toEqual({ type: "token", text: "t0" });
		expect(tokens[9_999]).toEqual({ type: "token", text: "t9999" });
		expect(events.at(-1)).toEqual({
			type: "done",
			usage: { promptTokens: 10, completionTokens: 10_000, totalTokens: 10_010 }
		});
		expect(maxGap).toBeLessThan(200);
	}, 60_000);
});
