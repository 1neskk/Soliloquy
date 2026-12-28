import { describe, expect, it } from "vitest";
import { isStreamEvent, readStreamEvents } from "../../src/lib/chat/stream";
import type { StreamEvent } from "../../src/lib/domain/types";

const done: StreamEvent = {
	type: "done",
	stats: { contextTokens: 2, tokensPerSecond: null, durationMs: 1234.5 }
};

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
				`data: ${JSON.stringify(done)}\n\n`
			])
		);
		expect(events).toEqual([
			{ type: "token", text: "Hello" },
			done
		]);
	});

	it("buffers partial lines across chunks", async () => {
		const events = await collect(
			responseFromChunks([
				'data: {"type":"token","te',
				'xt":"Hi"}\n',
				`\ndata: ${JSON.stringify(done)}\n\n`
			])
		);
		expect(events).toEqual([
			{ type: "token", text: "Hi" },
			done
		]);
	});

	it("skips malformed frames and still yields later valid frames", async () => {
		const events = await collect(
			responseFromChunks([
				"data: {not json}\n\n",
				'data: {"type":"token","text":"after"}\n\n',
				"data: [DONE]\n\n",
				`data: ${JSON.stringify(done)}\n\n`
			])
		);
		expect(events).toEqual([
			{ type: "token", text: "after" },
			done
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
	it("accepts every event shape and rejects others", () => {
		const call = { id: "a", name: "search", arguments: "{}", at: 0, result: null };
		expect(isStreamEvent({ type: "tool_call", call })).toBe(true);
		expect(isStreamEvent({ type: "tool_result", id: "a", result: { ok: true, text: "" } })).toBe(true);
		expect(isStreamEvent({ type: "tool_call", call: null })).toBe(false);
		expect(isStreamEvent({ type: "tool_result", result: { ok: true, text: "" } })).toBe(false);
		expect(isStreamEvent({ type: "tool_result", id: "a", result: null })).toBe(false);
		expect(isStreamEvent({ type: "token", text: "a" })).toBe(true);
		expect(isStreamEvent(done)).toBe(true);
		expect(isStreamEvent({ type: "error", message: "m" })).toBe(true);
		expect(isStreamEvent({ type: "token" })).toBe(false);
		expect(isStreamEvent({ type: "done" })).toBe(false);
		expect(isStreamEvent({ type: "done", stats: null })).toBe(false);
		expect(isStreamEvent({ type: "nope" })).toBe(false);
		expect(isStreamEvent("done")).toBe(false);
		expect(isStreamEvent(null)).toBe(false);
	});
});
