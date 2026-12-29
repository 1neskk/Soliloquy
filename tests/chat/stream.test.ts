import { describe, expect, it } from "vitest";
import { isStreamEvent, readStreamEvents } from "../../src/lib/chat/stream";
import type { StreamEvent } from "../../src/lib/domain/types";

function responseFromChunks(chunks: string[]): Response {
	const encoder = new TextEncoder();
	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			for (const chunk of chunks) {
				controller.enqueue(encoder.encode(chunk));
			}
			controller.close();
		}
	});
	return new Response(stream, { headers: { "Content-Type": "text/event-stream" } });
}

async function collect(response: Response): Promise<StreamEvent[]> {
	const events: StreamEvent[] = [];
	for await (const event of readStreamEvents(response)) {
		events.push(event);
	}
	return events;
}

describe("readStreamEvents", () => {
	it("yields token then done", async () => {
		const events = await collect(
			responseFromChunks([
				'data: {"type":"token","text":"Hello"}\n\n',
				'data: {"type":"done"}\n\n'
			])
		);
		expect(events).toEqual([
			{ type: "token", text: "Hello" },
			{ type: "done" }
		]);
	});

	it("buffers partial lines across chunks", async () => {
		const events = await collect(
			responseFromChunks([
				'data: {"type":"token","te',
				'xt":"Hi"}\n',
				"\n" + 'data: {"type":"done","usage":{"promptTokens":1,"completionTokens":1,"totalTokens":2}}\n\n'
			])
		);
		expect(events).toEqual([
			{ type: "token", text: "Hi" },
			{
				type: "done",
				usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 }
			}
		]);
	});

	it("skips malformed frames and still yields later valid frames", async () => {
		const events = await collect(
			responseFromChunks([
				"data: {not json}\n\n",
				'data: {"type":"token","text":"after"}\n\n',
				"data: [DONE]\n\n",
				'data: {"type":"done"}\n\n'
			])
		);
		expect(events).toEqual([
			{ type: "token", text: "after" },
			{ type: "done" }
		]);
	});

	it("ignores keep-alive and empty frames", async () => {
		const events = await collect(
			responseFromChunks([
				": keep-alive\n\n",
				"\n\n",
				'data: {"type":"token","text":"x"}\n\n'
			])
		);
		expect(events).toEqual([{ type: "token", text: "x" }]);
	});

	it("yields an error event", async () => {
		const events = await collect(
			responseFromChunks(['data: {"type":"error","message":"boom"}\n\n'])
		);
		expect(events).toEqual([{ type: "error", message: "boom" }]);
	});
});

describe("isStreamEvent", () => {
	it("accepts the three event shapes and rejects others", () => {
		expect(isStreamEvent({ type: "token", text: "a" })).toBe(true);
		expect(isStreamEvent({ type: "done" })).toBe(true);
		expect(isStreamEvent({ type: "error", message: "m" })).toBe(true);
		expect(isStreamEvent({ type: "token" })).toBe(false);
		expect(isStreamEvent({ type: "nope" })).toBe(false);
		expect(isStreamEvent("done")).toBe(false);
		expect(isStreamEvent(null)).toBe(false);
	});
});
