import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatSession, running } from "../../src/lib/chat/session.svelte";
import {
	asConversationId,
	asProviderId,
	type ReplyStats,
	type StreamEvent
} from "../../src/lib/domain/types";

const model = { providerId: asProviderId("p"), modelId: "m" };
const stats: ReplyStats = { contextTokens: 3, tokensPerSecond: 41.5, durationMs: 1234.5 };

interface OpenStream {
	emit: (event: StreamEvent) => void;
	end: () => void;
	signal: AbortSignal;
}

/** Streams the fake server holds open, by conversation id. */
let streams: Map<string, OpenStream>;
/** The `web` field of each message, in order. */
let web: unknown[];
let created: number;

function fakeServer(url: string, init?: RequestInit): Promise<Response> {
	if (url === "/api/conversations") {
		created += 1;
		return Promise.resolve(Response.json({ id: `c${created}`, title: "t", model }, { status: 201 }));
	}
	const id = url.split("/")[3];
	const signal = init!.signal!;
	web.push((JSON.parse(init!.body as string) as { web?: unknown }).web);
	const body = new ReadableStream<Uint8Array>({
		start(controller) {
			streams.set(id, {
				emit: (event) =>
					controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`)),
				end: () => controller.close(),
				signal
			});
		}
	});
	return Promise.resolve(new Response(body));
}

function send(session: ChatSession, content: string) {
	return session.send({ content, model, appendUser: true, onCreated: () => {} });
}

function finish(id: string, text: string) {
	streams.get(id)!.emit({ type: "token", text });
	streams.get(id)!.emit({ type: "done", stats });
	streams.get(id)!.end();
}

beforeEach(() => {
	streams = new Map();
	web = [];
	created = 0;
	vi.stubGlobal("fetch", fakeServer);
	vi.stubGlobal("requestAnimationFrame", (run: () => void) => setTimeout(run, 0));
	vi.stubGlobal("cancelAnimationFrame", clearTimeout);
});

afterEach(() => {
	vi.unstubAllGlobals();
	running.clear();
});

describe("ChatSession", () => {
	it("keeps a reply streaming while a new chat sends its own message", async () => {
		const first = new ChatSession();
		const firstDone = send(first, "one");
		await vi.waitFor(() => expect(streams.has("c1")).toBe(true));

		const second = new ChatSession();
		const secondDone = send(second, "two");
		await vi.waitFor(() => expect(streams.has("c2")).toBe(true));

		expect(streams.get("c1")!.signal.aborted).toBe(false);
		expect([...running.keys()]).toEqual(["c1", "c2"]);

		finish("c2", "second reply");
		await secondDone;
		finish("c1", "first reply");
		await firstDone;

		expect(first.messages.map((m) => [m.content, m.status])).toEqual([
			["one", "complete"],
			["first reply", "complete"]
		]);
		expect(second.messages.map((m) => [m.content, m.status])).toEqual([
			["two", "complete"],
			["second reply", "complete"]
		]);
		expect(running.size).toBe(0);
	});

	it("stops only its own reply and keeps the partial text", async () => {
		const stopped = new ChatSession(asConversationId("a"));
		const other = new ChatSession(asConversationId("b"));
		const stoppedDone = send(stopped, "one");
		const otherDone = send(other, "two");
		await vi.waitFor(() => expect(streams.size).toBe(2));
		streams.get("a")!.emit({ type: "token", text: "partial" });
		await vi.waitFor(() => expect(stopped.messages[1].content).toBe("partial"));

		stopped.stop();
		await stoppedDone;

		expect(stopped.messages[1]).toMatchObject({ content: "partial", status: "aborted" });
		expect([...running.keys()]).toEqual(["b"]);
		finish("b", "done");
		await otherDone;
		expect(other.messages[1]).toMatchObject({ content: "done", status: "complete" });
	});

	it("puts the stats on the reply when it is done, and on nothing else", async () => {
		const session = new ChatSession(asConversationId("a"));
		const done = send(session, "one");
		await vi.waitFor(() => expect(streams.has("a")).toBe(true));
		expect(session.messages.map((m) => m.stats)).toEqual([null, null]);

		finish("a", "reply");
		await done;

		expect(session.messages.map((m) => m.stats)).toEqual([null, stats]);
	});

	it("places a call after all the text that came before it, and fills in its result", async () => {
		const session = new ChatSession(asConversationId("a"));
		const done = send(session, "one");
		await vi.waitFor(() => expect(streams.has("a")).toBe(true));
		const { emit } = streams.get("a")!;
		const call = { id: "x", name: "search_documents", arguments: "{}", at: 5, result: null };

		// No frame is painted, so only the call itself can bring the text along.
		vi.stubGlobal("requestAnimationFrame", () => 1);
		emit({ type: "token", text: "Look." });
		emit({ type: "tool_call", call });
		await vi.waitFor(() => expect(session.messages[1].toolCalls).toEqual([call]));
		expect(session.messages[1].content).toBe("Look.");

		// Some servers use the same id for every call.
		emit({ type: "tool_result", id: "x", result: { ok: true, text: "first" } });
		emit({ type: "tool_call", call });
		emit({ type: "tool_result", id: "x", result: { ok: false, text: "second" } });
		finish("a", "\n\nOne cat.");
		await done;

		expect(session.messages[1]).toMatchObject({ content: "Look.\n\nOne cat.", status: "complete" });
		expect(session.messages[1].toolCalls.map((entry) => entry.result?.text)).toEqual([
			"first",
			"second"
		]);
	});

	it("asks for the web with each message while it is on, retries included", async () => {
		const session = new ChatSession(asConversationId("a"));
		const say = async (appendUser = true) => {
			streams.clear();
			const done = session.send({ content: "one", model, appendUser, onCreated: () => {} });
			await vi.waitFor(() => expect(streams.has("a")).toBe(true));
			finish("a", "reply");
			await done;
		};
		await say();
		session.web = true;
		await say();
		await say(false);
		session.web = false;
		await say();

		expect(web).toEqual([false, true, true, false]);
		expect(new ChatSession().web).toBe(false);
	});

	it("sends the first message of a chat as it was when the user sent it", async () => {
		const session = new ChatSession();
		session.web = true;
		const done = send(session, "one");
		session.web = false;
		await vi.waitFor(() => expect(streams.has("c1")).toBe(true));
		finish("c1", "reply");
		await done;
		expect(web).toEqual([true]);
	});

	it("leaves the running set when the provider fails", async () => {
		const session = new ChatSession(asConversationId("a"));
		const done = send(session, "one");
		await vi.waitFor(() => expect(streams.has("a")).toBe(true));
		streams.get("a")!.emit({ type: "error", message: "boom" });
		streams.get("a")!.end();
		await done;

		expect(session.messages[1].status).toBe("error");
		expect(session.streaming).toBe(false);
		expect(running.size).toBe(0);
	});
});
