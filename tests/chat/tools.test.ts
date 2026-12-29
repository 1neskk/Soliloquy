import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
	asProviderId,
	type Conversation,
	type ModelRef,
	type ReplyStats,
	type StreamEvent,
	type ToolCall
} from "../../src/lib/domain/types";
import { runChat } from "../../src/lib/server/chat/run";
import { defineTool, type Tool } from "../../src/lib/server/chat/tools";
import { closeDatabase, createDatabase, type AppDatabase } from "../../src/lib/server/db/client";
import { createRepositories, type Repositories } from "../../src/lib/server/db/repositories";
import type { ChatRequest, ProviderEvent } from "../../src/lib/server/providers/types";

const model: ModelRef = { providerId: asProviderId("provider-1"), modelId: "model-a" };
const stats: ReplyStats = { contextTokens: 30, tokensPerSecond: 41.5, durationMs: 200 };
const done: ProviderEvent = { type: "done", stats };

let dir: string;
let db: AppDatabase;
let repos: Repositories;
let conversation: Conversation;
let requests: ChatRequest[];
let toolRuns: string[];

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "llm-chat-tools-"));
	db = createDatabase(join(dir, "test.db"));
	repos = createRepositories(db);
	conversation = repos.conversations.create({ title: "tools", model, systemPrompt: "" });
	requests = [];
	toolRuns = [];
});

afterEach(() => {
	closeDatabase(db);
	rmSync(dir, { recursive: true, force: true });
	vi.useRealTimers();
});

const search = defineTool({
	name: "search",
	description: "Finds text",
	schema: z.object({ query: z.string(), limit: z.number().default(6) }),
	run({ query, limit }) {
		toolRuns.push(`${query} ${limit}`);
		return { ok: true, text: `Found ${query}` };
	}
});

const token = (text: string): ProviderEvent => ({ type: "token", text });

/** A request for one search per query. The ids are the queries. */
function ask(...queries: string[]): ProviderEvent {
	return {
		type: "tool_calls",
		calls: queries.map((query) => ({ id: query, name: "search", arguments: JSON.stringify({ query }) })),
		echo: `echo of ${queries.join(" and ")}`
	};
}

function answered(query: string, id = query) {
	return {
		id,
		name: "search",
		arguments: JSON.stringify({ query }),
		result: { ok: true, text: `Found ${query}` }
	};
}

/** Answers the first request with the first script, and so on. The last script repeats. */
function run(
	scripts: ProviderEvent[][],
	{ tools = [search], signal = new AbortController().signal }: { tools?: Tool[]; signal?: AbortSignal } = {}
): AsyncIterable<StreamEvent> {
	return runChat({
		repositories: repos,
		registry: {
			get: () => ({
				listModels: async () => [],
				async *streamChat(request) {
					// Adapters end quietly once the signal aborts.
					if (request.signal?.aborted) return;
					requests.push(request);
					yield* scripts[Math.min(requests.length, scripts.length) - 1]!;
				}
			})
		},
		conversation,
		content: "Pets?",
		model,
		tools,
		signal
	});
}

async function collect(iterable: AsyncIterable<StreamEvent>): Promise<StreamEvent[]> {
	const events: StreamEvent[] = [];
	for await (const event of iterable) events.push(event);
	return events;
}

function stored() {
	return repos.messages.listByConversation(conversation.id).at(-1)!;
}

/** Stores a turn as an earlier run would have left it. */
function storeReply(content: string, toolCalls: ToolCall[]): void {
	repos.messages.append(conversation.id, {
		role: "user",
		content: "Before",
		model: null,
		status: "complete"
	});
	const reply = repos.messages.append(conversation.id, {
		role: "assistant",
		content: "",
		model,
		status: "streaming"
	});
	repos.messages.update(reply.id, { content, status: "complete", stats: null, toolCalls });
}

describe("runChat with tools", () => {
	it("runs a call and answers from its result in one reply", async () => {
		const events = await collect(
			run([
				[token("Let me look."), ask("pets"), { type: "done", stats: { ...stats, contextTokens: 10 } }],
				[token("One "), token("cat."), done]
			])
		);

		const call = { id: "pets", name: "search", arguments: '{"query":"pets"}', at: 12 };
		const result = { ok: true, text: "Found pets" };
		expect(events).toEqual([
			{ type: "token", text: "Let me look." },
			{ type: "tool_call", call: { ...call, result: null } },
			{ type: "tool_result", id: "pets", result },
			{ type: "token", text: "\n\nOne " },
			{ type: "token", text: "cat." },
			{ type: "done", stats: expect.objectContaining({ contextTokens: 30, tokensPerSecond: 41.5 }) }
		]);
		expect(toolRuns).toEqual(["pets 6"]);
		expect(stored()).toMatchObject({
			content: "Let me look.\n\nOne cat.",
			status: "complete",
			stats: { contextTokens: 30 },
			toolCalls: [{ ...call, result }]
		});
		expect(repos.messages.listByConversation(conversation.id)).toHaveLength(2);
	});

	it("sends each request the whole run so far, with the same tools and system prompt", async () => {
		await collect(
			run([[token("First."), ask("pets"), done], [ask("cats", "dogs"), done], [token("One cat."), done]])
		);

		expect(requests.map((request) => request.messages)).toEqual([
			[{ role: "user", content: "Pets?" }],
			[
				{ role: "user", content: "Pets?" },
				{ role: "assistant", content: "First.", calls: [answered("pets")], echo: "echo of pets" }
			],
			[
				{ role: "user", content: "Pets?" },
				{ role: "assistant", content: "First.", calls: [answered("pets")], echo: "echo of pets" },
				{
					role: "assistant",
					content: "",
					calls: [answered("cats"), answered("dogs")],
					echo: "echo of cats and dogs"
				}
			]
		]);
		expect(new Set(requests.map((request) => request.systemPrompt)).size).toBe(1);
		expect(requests.map((request) => request.tools)).toEqual([[search], [search], [search]]);
		expect(search.inputSchema).toEqual({
			type: "object",
			properties: { query: { type: "string" }, limit: { type: "number", default: 6 } },
			required: ["query"]
		});
		expect(stored().toolCalls.map((call) => [call.id, call.at])).toEqual([
			["pets", 6],
			["cats", 6],
			["dogs", 6]
		]);
	});

	it("adds no blank line after text that ends with one, or when there is no text yet", async () => {
		await collect(run([[ask("pets"), done], [token("Look.\n"), ask("cats"), done], [token("Done."), done]]));
		expect(stored().content).toBe("Look.\nDone.");
	});

	it("measures the time over the whole run", async () => {
		vi.useFakeTimers({ toFake: ["performance"] });
		const slow = defineTool({
			name: "search",
			description: "",
			schema: z.object({}),
			run() {
				vi.advanceTimersByTime(700);
				return { ok: true, text: "" };
			}
		});
		const events = await collect(run([[ask("pets"), done], [token("Hi"), done]], { tools: [slow] }));
		expect(events.at(-1)).toEqual({ type: "done", stats: { ...stats, durationMs: 900 } });
	});

	it.each([
		{ name: "a tool that does not exist", tool: "nope", args: "{}", says: /no tool.*nope/ },
		{ name: "broken JSON", tool: "search", args: '{"query', says: /not valid JSON/ },
		{ name: "a missing argument", tool: "search", args: "{}", says: /query/ },
		{ name: "a tool that throws", tool: "broken", args: "{}", says: /disk is full/ }
	])("tells the model about $name and goes on", async ({ tool, args, says }) => {
		const broken = defineTool({
			name: "broken",
			description: "",
			schema: z.object({}),
			run() {
				throw new Error("disk is full");
			}
		});
		const calls: ProviderEvent = {
			type: "tool_calls",
			calls: [{ id: "a", name: tool, arguments: args }],
			echo: null
		};

		const events = await collect(
			run([[calls, done], [token("Sorry."), done]], { tools: [search, broken] })
		);

		const result = { ok: false, text: expect.stringMatching(says) };
		expect(events).toContainEqual({ type: "tool_result", id: "a", result });
		expect(requests[1]!.messages.at(-1)).toMatchObject({ calls: [{ id: "a", result }] });
		expect(stored()).toMatchObject({ content: "Sorry.", status: "complete", toolCalls: [{ result }] });
	});

	it("stops running calls in the eighth round and lets the model answer", async () => {
		const scripts = Array.from({ length: 8 }, (_, index) => [ask(`q${index + 1}`), done]);
		await collect(run([...scripts, [token("That is all."), done]]));

		expect(toolRuns).toEqual(["q1 6", "q2 6", "q3 6", "q4 6", "q5 6", "q6 6", "q7 6"]);
		expect(requests).toHaveLength(9);
		expect(requests[8]!.tools).toEqual([search]);
		expect(requests[8]!.messages.at(-1)).toMatchObject({
			calls: [
				{
					id: "q8",
					result: { ok: false, text: "Tool limit reached. Answer now with what you have." }
				}
			]
		});
		expect(stored()).toMatchObject({ content: "That is all.", status: "complete" });
	});

	it("ends with an error when the model calls again after the limit", async () => {
		const events = await collect(run([[ask("again"), done]]));

		expect(requests).toHaveLength(9);
		expect(events.at(-1)?.type).toBe("error");
		expect(stored().status).toBe("error");
		expect(stored().toolCalls).toHaveLength(8);
	});

	it("keeps the text and the calls when a later request fails", async () => {
		const events = await collect(
			run([[token("Look."), ask("pets"), done], [{ type: "error", message: "overloaded" }]])
		);
		expect(events.at(-1)).toEqual({ type: "error", message: "overloaded" });
		expect(stored()).toMatchObject({
			content: "Look.",
			status: "error",
			stats: null,
			toolCalls: [{ id: "pets", result: { ok: true } }]
		});
	});
});

describe("stopping a reply with tools", () => {
	it("does not wait for a running call, and stores it without a result", async () => {
		const controller = new AbortController();
		const stuck: Tool = { ...search, run: () => new Promise(() => {}) };
		const iterator = run([[token("Look."), ask("pets"), done]], {
			tools: [stuck],
			signal: controller.signal
		})[Symbol.asyncIterator]();

		await iterator.next();
		expect((await iterator.next()).value).toMatchObject({ type: "tool_call" });
		const next = iterator.next();
		controller.abort();

		expect(await next).toMatchObject({ done: true });
		expect(stored()).toMatchObject({
			content: "Look.",
			status: "aborted",
			toolCalls: [{ id: "pets", result: null }]
		});
	});

	it("tells the running call, so it can end its own work", async () => {
		const controller = new AbortController();
		let received: AbortSignal | undefined;
		const slow = defineTool({
			name: "search",
			description: "",
			schema: z.object({}),
			run(_input, signal) {
				received = signal;
				return new Promise(() => {});
			}
		});
		const events = collect(run([[ask("pets"), done]], { tools: [slow], signal: controller.signal }));
		await vi.waitFor(() => expect(received?.aborted).toBe(false));

		controller.abort();

		await events;
		expect(received?.aborted).toBe(true);
	});

	it("keeps the result of a call that finished, and asks the model nothing more", async () => {
		const controller = new AbortController();
		const events: StreamEvent[] = [];
		for await (const event of run([[ask("pets"), done]], { signal: controller.signal })) {
			events.push(event);
			if (event.type === "tool_result") controller.abort();
		}

		expect(events.map((event) => event.type)).toEqual(["tool_call", "tool_result"]);
		expect(requests).toHaveLength(1);
		expect(stored()).toMatchObject({
			status: "aborted",
			toolCalls: [{ id: "pets", result: { ok: true, text: "Found pets" } }]
		});
	});
});

describe("history with tool calls", () => {
	const call = (query: string, at: number, result: ToolCall["result"]): ToolCall => ({
		id: "same",
		name: "search",
		arguments: JSON.stringify({ query }),
		at,
		result
	});
	const found = (query: string) => ({ ok: true, text: `Found ${query}` });

	beforeEach(() => {
		const content = "Look.\n\nMore.\n";
		storeReply(content, [
			call("a", 5, found("a")),
			call("b", 5, found("b")),
			call("c", content.length, null)
		]);
		storeReply("", []);
	});

	it("repeats the calls where they happened, each with its own id and a result", async () => {
		await collect(run([[token("Hi"), done]]));

		const messages = requests[0]!.messages;
		expect(messages).toEqual([
			{ role: "user", content: "Before" },
			{
				role: "assistant",
				content: "Look.",
				calls: [answered("a", "past00001"), answered("b", "past00002")]
			},
			{
				role: "assistant",
				content: "\n\nMore.\n",
				calls: [
					{
						...answered("c", "past00003"),
						result: { ok: false, text: "Stopped before it finished." }
					}
				]
			},
			{ role: "user", content: "Before" },
			{ role: "user", content: "Pets?" }
		]);
	});

	it("leaves out the calls of a tool that is not offered, and joins the text around them", async () => {
		const secret = { ok: true, text: "SECRET" };
		storeReply("One.\n\nTwo.\n\nThree.", [
			{ id: "a", name: "other", arguments: "{}", at: 4, result: secret },
			call("d", 10, { ok: true, text: "Found d" }),
			{ id: "b", name: "other", arguments: "{}", at: 10, result: secret }
		]);
		await collect(run([[token("Hi"), done]]));

		expect(requests[0]!.messages.slice(-4)).toEqual([
			{ role: "user", content: "Before" },
			{ role: "assistant", content: "One.\n\nTwo.", calls: [answered("d", "past00004")] },
			{ role: "assistant", content: "\n\nThree." },
			{ role: "user", content: "Pets?" }
		]);
		expect(JSON.stringify(requests)).not.toContain("SECRET");
	});

	it("is text only when the run has no tools", async () => {
		await collect(run([[token("Hi"), done]], { tools: [] }));

		expect(requests[0]!.messages).toEqual([
			{ role: "user", content: "Before" },
			{ role: "assistant", content: "Look.\n\nMore.\n" },
			{ role: "user", content: "Before" },
			{ role: "user", content: "Pets?" }
		]);
		expect(requests[0]).not.toHaveProperty("tools");
	});
});

describe("a model that cannot use tools", () => {
	const rejected = (message: string): ProviderEvent => ({ type: "error", message, rejected: true });

	it("answers as plain chat, without old results", async () => {
		storeReply("One cat.", [
			{ id: "a", name: "search", arguments: "{}", at: 0, result: { ok: true, text: "SECRET" } }
		]);
		const events = await collect(run([[rejected("no tools here")], [token("Hi"), done]]));

		expect(events.map((event) => event.type)).toEqual(["token", "done"]);
		expect(requests).toHaveLength(2);
		expect(JSON.stringify(requests[0])).toContain("SECRET");
		expect(requests[1]).not.toHaveProperty("tools");
		expect(requests[1]!.messages).toEqual([
			{ role: "user", content: "Before" },
			{ role: "assistant", content: "One cat." },
			{ role: "user", content: "Pets?" }
		]);
		expect(stored()).toMatchObject({ content: "Hi", status: "complete" });
	});

	it("tries plain chat only once, and reports its error", async () => {
		const events = await collect(run([[rejected("no tools here")], [rejected("unknown model")]]));
		expect(events).toEqual([{ type: "error", message: "unknown model" }]);
		expect(requests).toHaveLength(2);
		expect(stored().status).toBe("error");
	});

	it.each([
		{ name: "a request without tools", tools: [], script: [[rejected("too long")]], sent: 1 },
		{ name: "a later request", tools: [search], script: [[ask("pets"), done], [rejected("too long")]], sent: 2 },
		{
			name: "an error that is no rejection",
			tools: [search],
			script: [[{ type: "error", message: "too long" } as ProviderEvent]],
			sent: 1
		}
	])("does not repeat $name", async ({ tools, script, sent }) => {
		const events = await collect(run(script, { tools }));
		expect(events.at(-1)).toEqual({ type: "error", message: "too long" });
		expect(requests).toHaveLength(sent);
	});
});
