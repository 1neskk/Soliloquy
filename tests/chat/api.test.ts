import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { asConversationId, type StreamEvent } from "../../src/lib/domain/types";
import { closeDatabase, getDatabase, type AppDatabase } from "../../src/lib/server/db/client";
import { createRepositories } from "../../src/lib/server/db/repositories";
import { getChatRegistry } from "../../src/lib/server/chat/registry";
import {
	GET as listConversations,
	POST as createConversation
} from "../../src/routes/api/conversations/+server";
import {
	DELETE as deleteConversation,
	GET as getConversation,
	PATCH as renameConversation
} from "../../src/routes/api/conversations/[id]/+server";
import { POST as postMessage } from "../../src/routes/api/conversations/[id]/messages/+server";
import { POST as suggestTitle } from "../../src/routes/api/conversations/[id]/title/+server";
import { GET as listModels } from "../../src/routes/api/models/+server";
import { GET as listSuggestions } from "../../src/routes/api/suggestions/+server";

let dir: string;
let db: AppDatabase;
let server: Server;
let savedSecret: string | undefined;
let providerId: string;
let chatRequests: { model: string; messages: { role: string; content: string }[] }[];
/** When set, the mock answers a chat request with this text at once. */
let instantReply: string | null;
let replyGate: Promise<void>;
let failReplies: boolean;

function startMockServer(): Promise<Server> {
	const mock = createServer((request, response) => {
		if (request.method === "GET" && request.url === "/models") {
			response.writeHead(200, { "Content-Type": "application/json" });
			response.end(JSON.stringify({ data: [{ id: "mock-model" }, { id: "mock-model-2" }] }));
			return;
		}
		if (request.method === "POST" && request.url === "/chat/completions") {
			let body = "";
			request.on("data", (chunk) => (body += chunk));
			request.on("end", () => chatRequests.push(JSON.parse(body)));
			if (failReplies) {
				response.writeHead(500);
				request.on("end", () => response.end("Overloaded"));
				return;
			}
			response.writeHead(200, { "Content-Type": "text/event-stream" });
			if (instantReply !== null) {
				const delta = { choices: [{ index: 0, delta: { content: instantReply } }] };
				const frames = `data: ${JSON.stringify(delta)}\n\ndata: [DONE]\n\n`;
				const gate = replyGate;
				request.on("end", () => void gate.then(() => response.end(frames)));
				return;
			}
			response.write(
				'data: {"choices":[{"index":0,"delta":{"content":"Hello"},"finish_reason":null}]}\n\n'
			);
			// Slow second token so an abort test can disconnect mid-stream.
			setTimeout(() => {
				if (response.destroyed) {
					return;
				}
				response.write(
					'data: {"choices":[{"index":0,"delta":{"content":", world!"},"finish_reason":"stop"}]}\n\n'
				);
				response.write(
					'data: {"choices":[],"usage":{"prompt_tokens":5,"completion_tokens":3,"total_tokens":8}}\n\n'
				);
				response.write("data: [DONE]\n\n");
				response.end();
			}, 1000);
			return;
		}
		response.writeHead(404);
		response.end();
	});
	return new Promise((resolve, reject) => {
		mock.once("error", reject);
		mock.listen(0, "127.0.0.1", () => resolve(mock));
	});
}

beforeEach(async () => {
	chatRequests = [];
	instantReply = null;
	replyGate = Promise.resolve();
	failReplies = false;
	savedSecret = process.env.PROVIDER_KEY_SECRET;
	process.env.PROVIDER_KEY_SECRET = Buffer.from(randomBytes(32)).toString("base64");
	dir = mkdtempSync(join(tmpdir(), "llm-chat-api-"));
	process.env.DATABASE_PATH = join(dir, "test.db");
	server = await startMockServer();
	const port = (server.address() as AddressInfo).port;
	db = getDatabase();
	const provider = createRepositories(db).providers.create({
		name: "mock",
		kind: "openai-compatible",
		baseUrl: `http://127.0.0.1:${port}`,
		enabled: true,
		apiKey: ""
	});
	providerId = provider.id;
});

afterEach(async () => {
	server.closeAllConnections();
	await new Promise<void>((resolve) => server.close(() => resolve()));
	closeDatabase(db);
	rmSync(dir, { recursive: true, force: true });
	delete process.env.DATABASE_PATH;
	if (savedSecret === undefined) {
		delete process.env.PROVIDER_KEY_SECRET;
	} else {
		process.env.PROVIDER_KEY_SECRET = savedSecret;
	}
});

function jsonRequest(body: unknown): Request {
	return new Request("http://localhost/api", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body)
	});
}

async function makeConversation(body: Record<string, unknown> = {}) {
	const response = await createConversation({
		request: jsonRequest({ model: { providerId, modelId: "mock-model" }, ...body })
	});
	expect(response.status).toBe(201);
	return (await response.json()) as { id: string };
}

async function readSseEvents(response: Response): Promise<StreamEvent[]> {
	const text = await response.text();
	return text
		.split("\n\n")
		.filter((frame) => frame.startsWith("data: "))
		.map((frame) => JSON.parse(frame.slice("data: ".length)) as StreamEvent);
}

describe("conversation endpoints", () => {
	it("creates a conversation with defaults and lists it", async () => {
		const created = await makeConversation();
		expect(created.id).toBeTruthy();
		const listed = (await listConversations().json()) as { id: string }[];
		expect(listed.map((entry) => entry.id)).toContain(created.id);

		const fetched = await getConversation({ params: { id: created.id } });
		expect(fetched.status).toBe(200);
		const body = (await fetched.json()) as { conversation: { title: string; systemPrompt: string }; messages: unknown[] };
		expect(body.conversation.title).toBe("New conversation");
		expect(body.conversation.systemPrompt).toBe("");
		expect(body.messages).toEqual([]);
	});

	it("rejects an unknown provider and a malformed body", async () => {
		const unknown = await createConversation({
			request: jsonRequest({ model: { providerId: "nope", modelId: "mock-model" } })
		});
		expect(unknown.status).toBe(400);
		const malformed = await createConversation({
			request: jsonRequest({ model: { providerId } })
		});
		expect(malformed.status).toBe(400);
	});

	it("returns 404 for a missing conversation", async () => {
		expect((await getConversation({ params: { id: "missing" } })).status).toBe(404);
		const posted = await postMessage({
			request: jsonRequest({ content: "hi" }),
			params: { id: "missing" }
		});
		expect(posted.status).toBe(404);
	});
});

describe("DELETE /api/conversations/[id]", () => {
	it("removes the conversation and its messages and leaves others alone", async () => {
		const target = await makeConversation();
		const other = await makeConversation();
		for (const { id } of [target, other]) {
			const response = await postMessage({
				request: jsonRequest({ content: "Say hello" }),
				params: { id }
			});
			await response.text();
		}

		expect(deleteConversation({ params: { id: target.id } }).status).toBe(204);

		expect(getConversation({ params: { id: target.id } }).status).toBe(404);
		const listed = (await listConversations().json()) as { id: string }[];
		expect(listed.map((entry) => entry.id)).toEqual([other.id]);
		const { messages } = createRepositories(db);
		expect(messages.listByConversation(asConversationId(target.id))).toEqual([]);
		expect(messages.listByConversation(asConversationId(other.id))).toHaveLength(2);
	});

	it("returns 404 for a missing or already deleted conversation", async () => {
		const { id } = await makeConversation();
		expect(deleteConversation({ params: { id: "missing" } }).status).toBe(404);
		expect(deleteConversation({ params: { id } }).status).toBe(204);
		expect(deleteConversation({ params: { id } }).status).toBe(404);
	});

	it("deletes during a run without breaking the stream or restoring rows", async () => {
		const { id } = await makeConversation();
		const response = await postMessage({
			request: jsonRequest({ content: "Say hello" }),
			params: { id }
		});

		expect(deleteConversation({ params: { id } }).status).toBe(204);

		const events = await readSseEvents(response);
		expect(events.at(-1)?.type).toBe("done");
		expect(getConversation({ params: { id } }).status).toBe(404);
		expect(
			createRepositories(db).messages.listByConversation(asConversationId(id))
		).toEqual([]);
	});
});

describe("PATCH /api/conversations/[id]", () => {
	it("renames the conversation without moving it in the list", async () => {
		const older = await makeConversation({ title: "Older" });
		const newer = await makeConversation({ title: "Newer" });

		const response = await renameConversation({
			request: jsonRequest({ title: "  Tides  " }),
			params: { id: older.id }
		});

		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({ id: older.id, title: "Tides" });
		const listed = (await listConversations().json()) as { id: string; title: string }[];
		expect(listed.map((entry) => [entry.id, entry.title])).toEqual([
			[newer.id, "Newer"],
			[older.id, "Tides"]
		]);
	});

	it("rejects a blank or oversized title and a missing conversation", async () => {
		const { id } = await makeConversation({ title: "Kept" });
		for (const title of ["   ", "x".repeat(101)]) {
			const response = await renameConversation({ request: jsonRequest({ title }), params: { id } });
			expect(response.status).toBe(400);
		}
		const missing = await renameConversation({
			request: jsonRequest({ title: "Tides" }),
			params: { id: "missing" }
		});
		expect(missing.status).toBe(404);
		const listed = (await listConversations().json()) as { title: string }[];
		expect(listed.map((entry) => entry.title)).toEqual(["Kept"]);
	});
});

describe("POST /api/conversations/[id]/title", () => {
	async function conversationWithMessage() {
		const { id } = await makeConversation({ title: "Kept" });
		createRepositories(db).messages.append(asConversationId(id), {
			role: "user",
			content: "Why are there two tides a day?",
			model: null,
			status: "complete"
		});
		return id;
	}

	it("suggests a clean title from the chosen model and saves nothing", async () => {
		const id = await conversationWithMessage();
		instantReply = '"Two Tides a Day"\n\nI chose this because...';

		const response = await suggestTitle({
			request: jsonRequest({ model: { providerId, modelId: "mock-model-2" } }),
			params: { id }
		});

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ title: "Two Tides a Day" });
		expect(chatRequests.at(-1)?.model).toBe("mock-model-2");
		expect(chatRequests.at(-1)?.messages.at(-1)?.content).toContain("Why are there two tides a day?");
		const stored = createRepositories(db);
		expect(stored.conversations.get(asConversationId(id))?.title).toBe("Kept");
		expect(stored.messages.listByConversation(asConversationId(id))).toHaveLength(1);
	});

	it("answers 502 for an empty reply, 400 for an unknown provider, 404 with no messages", async () => {
		const id = await conversationWithMessage();
		const empty = await makeConversation();
		instantReply = " ";
		const status = async (target: string, provider: string) =>
			(
				await suggestTitle({
					request: jsonRequest({ model: { providerId: provider, modelId: "mock-model" } }),
					params: { id: target }
				})
			).status;

		expect(await status(id, providerId)).toBe(502);
		expect(await status(id, "nope")).toBe(400);
		expect(await status(empty.id, providerId)).toBe(404);
	});
});

describe("GET /api/models", () => {
	it("lists models from enabled providers", async () => {
		const response = await listModels();
		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toEqual([
			{
				providerId,
				name: "mock",
				models: [
					{ id: "mock-model", contextLength: null },
					{ id: "mock-model-2", contextLength: null }
				]
			}
		]);
	});
});

describe("POST /api/conversations/[id]/messages", () => {
	it("streams SSE frames and persists a complete assistant row", async () => {
		const { id } = await makeConversation();
		const response = await postMessage({
			request: jsonRequest({ content: "Say hello" }),
			params: { id }
		});
		expect(response.status).toBe(200);
		expect(response.headers.get("Content-Type")).toBe("text/event-stream");
		expect(response.headers.get("Cache-Control")).toBe("no-cache");
		expect(await readSseEvents(response)).toEqual([
			{ type: "token", text: "Hello" },
			{ type: "token", text: ", world!" },
			{
				type: "done",
				stats: {
					contextTokens: 8,
					tokensPerSecond: expect.any(Number),
					durationMs: expect.any(Number)
				}
			}
		]);
		const messages = createRepositories(db).messages.listByConversation(
			asConversationId(id)
		);
		expect(messages.map((message) => [message.role, message.content, message.status])).toEqual([
			["user", "Say hello", "complete"],
			["assistant", "Hello, world!", "complete"]
		]);
	});

	it("rejects a second concurrent run with 409 and writes only one assistant row", async () => {
		const { id } = await makeConversation();
		const first = await postMessage({
			request: jsonRequest({ content: "Say hello" }),
			params: { id }
		});
		expect(first.status).toBe(200);
		const second = await postMessage({
			request: jsonRequest({ content: "Again" }),
			params: { id }
		});
		expect(second.status).toBe(409);
		expect(await readSseEvents(first)).toEqual([
			{ type: "token", text: "Hello" },
			{ type: "token", text: ", world!" },
			{
				type: "done",
				stats: {
					contextTokens: 8,
					tokensPerSecond: expect.any(Number),
					durationMs: expect.any(Number)
				}
			}
		]);
		const messages = createRepositories(db).messages.listByConversation(
			asConversationId(id)
		);
		expect(messages.map((message) => [message.role, message.content, message.status])).toEqual([
			["user", "Say hello", "complete"],
			["assistant", "Hello, world!", "complete"]
		]);
	});

	it("rejects empty content and an unknown model override", async () => {
		const { id } = await makeConversation();
		expect(
			(await postMessage({ request: jsonRequest({ content: "  " }), params: { id } })).status
		).toBe(400);
		expect(
			(
				await postMessage({
					request: jsonRequest({
						content: "hi",
						model: { providerId: "nope", modelId: "mock-model" }
					}),
					params: { id }
				})
			).status
		).toBe(400);
	});

	it("aborts the provider request on client disconnect and persists the partial row", async () => {
		const { id } = await makeConversation();
		const response = await postMessage({
			request: jsonRequest({ content: "Say hello" }),
			params: { id }
		});
		const reader = response.body!.getReader();
		const decoder = new TextDecoder();
		let buffer = "";
		let first: StreamEvent | undefined;
		while (!first) {
			const { done, value } = await reader.read();
			if (done) {
				break;
			}
			buffer += decoder.decode(value, { stream: true });
			const frameEnd = buffer.indexOf("\n\n");
			if (frameEnd !== -1) {
				first = JSON.parse(buffer.slice("data: ".length, frameEnd)) as StreamEvent;
			}
		}
		expect(first).toEqual({ type: "token", text: "Hello" });
		await reader.cancel();

		const deadline = Date.now() + 3000;
		let assistant: { content: string; status: string } | undefined;
		while (Date.now() < deadline) {
			const messages = createRepositories(db).messages.listByConversation(
				asConversationId(id)
			);
			const row = messages.find((message) => message.role === "assistant");
			if (row && row.status === "aborted") {
				assistant = row;
				break;
			}
			await new Promise((resolve) => setTimeout(resolve, 25));
		}
		expect(assistant).toMatchObject({ content: "Hello", status: "aborted" });
	});
});

describe("GET /api/suggestions", () => {
	const HOUR_MS = 60 * 60 * 1000;
	const FIRST = ["Why are there two tides?", "How do submarines float?", "What is a haiku?"];
	const SECOND = ["Who invented zero?", "How does yeast work?", "Why is Mars red?"];

	const THREE_TITLES = "Poems\nSubmarines\nTides";
	async function makeThreeChats() {
		const oldest = await makeConversation({ title: "Tides" });
		await makeConversation({ title: "Submarines" });
		const newest = await makeConversation({ title: "Poems" });
		return { oldest: oldest.id, newest: newest.id };
	}

	async function storedSuggestions() {
		return (await listSuggestions().json()) as string[];
	}

	async function waitForSuggestions(prompts: string[]) {
		await vi.waitFor(async () => expect(await storedSuggestions()).toEqual(prompts));
	}

	async function reply(id: string) {
		return readSseEvents(
			await postMessage({ request: jsonRequest({ content: "Hi" }), params: { id } })
		);
	}

	function requestContents() {
		return chatRequests.map((request) => request.messages.at(-1)?.content);
	}

	beforeEach(() => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.spyOn(console, "warn").mockImplementation(() => undefined);
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	it("returns prompts from the model that answered, based on chats with its provider", async () => {
		const other = createRepositories(db).providers.create({
			name: "other",
			kind: "openai-compatible",
			baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
			enabled: true,
			apiKey: ""
		});
		getChatRegistry().reload();
		await makeConversation({ title: "Tides" });
		await makeConversation({ title: "Submarines\n\nand boats" });
		await makeConversation({
			title: "Private",
			model: { providerId: other.id, modelId: "mock-model" }
		});
		const { id } = await makeConversation({ title: "Poems" });
		expect(await storedSuggestions()).toEqual([]);

		const response = await postMessage({
			request: jsonRequest({ content: "Hi", model: { providerId, modelId: "mock-model-2" } }),
			params: { id }
		});
		await vi.waitFor(() => expect(chatRequests).toHaveLength(1));
		instantReply = [
			"Two topics are tides and submarines.",
			"Here are three prompts:",
			"```text",
			'1. "Why are there two tides?"',
			"- **How do submarines float?**",
			"3.5 mm or USB-C headphones?",
			"```",
			""
		].join("\n");
		expect((await readSseEvents(response)).at(-1)?.type).toBe("done");

		await waitForSuggestions([
			"Why are there two tides?",
			"How do submarines float?",
			"3.5 mm or USB-C headphones?"
		]);
		expect(requestContents()).toEqual(["Hi", "Poems\nSubmarines and boats\nTides"]);
		expect(chatRequests[1].model).toBe("mock-model-2");
	});

	it("asks after the first chat, then again only after a new chat", async () => {
		const { id: first } = await makeConversation({ title: "Tides" });
		instantReply = FIRST.join("\n");
		await reply(first);
		await waitForSuggestions(FIRST);

		instantReply = SECOND.join("\n");
		vi.setSystemTime(Date.now() + 48 * HOUR_MS);
		await reply(first);
		const { id: second } = await makeConversation({ title: "Submarines" });
		vi.setSystemTime(Date.now() + 1);
		await reply(second);

		await waitForSuggestions(SECOND);
		expect(requestContents()).toEqual(["Hi", "Tides", "Hi", "Hi", "Submarines\nTides"]);
	});

	it("does not ask again for a new chat with another provider", async () => {
		const other = createRepositories(db).providers.create({
			name: "other",
			kind: "openai-compatible",
			baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
			enabled: true,
			apiKey: ""
		});
		getChatRegistry().reload();
		const { id } = await makeConversation({ title: "Tides" });
		instantReply = FIRST.join("\n");
		await reply(id);
		await waitForSuggestions(FIRST);

		vi.setSystemTime(Date.now() + 1);
		const { id: otherId } = await makeConversation({
			title: "Private",
			model: { providerId: other.id, modelId: "mock-model" }
		});
		vi.setSystemTime(Date.now() + 1);
		instantReply = SECOND.join("\n");
		await reply(id);
		await reply(otherId);

		await waitForSuggestions(SECOND);
		expect(requestContents()).toEqual(["Hi", "Tides", "Hi", "Hi", "Private"]);
	});

	it("keeps the set after an unusable reply and retries after the next new chat", async () => {
		const { id: first } = await makeConversation({ title: "Tides" });
		instantReply = FIRST.join("\n");
		await reply(first);
		await waitForSuggestions(FIRST);

		vi.setSystemTime(Date.now() + 1);
		const { id: second } = await makeConversation({ title: "Submarines" });
		vi.setSystemTime(Date.now() + 1);
		instantReply = "Why is Mars red?\nWhy is Mars red?\nWho invented zero?";
		await reply(second);
		await vi.waitFor(() => expect(console.warn).toHaveBeenCalledOnce());
		expect(await storedSuggestions()).toEqual(FIRST);

		instantReply = SECOND.join("\n");
		await reply(second);
		vi.setSystemTime(Date.now() + 1);
		const { id: third } = await makeConversation({ title: "Poems" });
		vi.setSystemTime(Date.now() + 1);
		await reply(third);

		await waitForSuggestions(SECOND);
		expect(requestContents()).toEqual([
			"Hi",
			"Tides",
			"Hi",
			"Submarines\nTides",
			"Hi",
			"Hi",
			THREE_TITLES
		]);
	});

	it("drops the result of an attempt that a newer one overtook", async () => {
		const { id: first } = await makeConversation({ title: "Tides" });
		instantReply = FIRST.join("\n");
		await reply(first);
		let release = () => {};
		replyGate = new Promise((resolve) => (release = resolve));
		await vi.waitFor(() => expect(chatRequests).toHaveLength(2));

		replyGate = Promise.resolve();
		instantReply = SECOND.join("\n");
		vi.setSystemTime(Date.now() + 1);
		const { id: second } = await makeConversation({ title: "Submarines" });
		vi.setSystemTime(Date.now() + 1);
		await reply(second);
		await waitForSuggestions(SECOND);

		release();
		await reply(second);
		expect(await storedSuggestions()).toEqual(SECOND);
		expect(requestContents()).toEqual(["Hi", "Tides", "Hi", "Submarines\nTides", "Hi"]);
	});

	it("starts no attempt after a reply that failed or was stopped", async () => {
		const { newest } = await makeThreeChats();

		failReplies = true;
		expect((await reply(newest)).at(-1)?.type).toBe("error");
		failReplies = false;

		const stopped = await postMessage({ request: jsonRequest({ content: "Hi" }), params: { id: newest } });
		const reader = stopped.body!.getReader();
		await reader.read();
		await reader.cancel();
		await vi.waitFor(() =>
			expect(
				createRepositories(db).messages.listByConversation(asConversationId(newest)).at(-1)?.status
			).toBe("aborted")
		);

		instantReply = FIRST.join("\n");
		await reply(newest);
		await waitForSuggestions(FIRST);
		expect(requestContents()).toEqual(["Hi", "Hi", "Hi", THREE_TITLES]);
	});

	it("empties the set when a chat is deleted", async () => {
		instantReply = FIRST.join("\n");
		const { oldest, newest } = await makeThreeChats();
		await reply(newest);
		await waitForSuggestions(FIRST);

		deleteConversation({ params: { id: oldest } });
		expect(await storedSuggestions()).toEqual([]);
	});

	it("drops the result of an attempt that a delete interrupted", async () => {
		const { id: deleted } = await makeConversation({ title: "Tides" });
		await makeConversation({ title: "Submarines" });
		await makeConversation({ title: "Kites" });
		const { id } = await makeConversation({ title: "Poems" });

		instantReply = FIRST.join("\n");
		await reply(id);
		let release = () => {};
		replyGate = new Promise((resolve) => (release = resolve));
		await vi.waitFor(() => expect(chatRequests).toHaveLength(2));
		deleteConversation({ params: { id: deleted } });

		replyGate = Promise.resolve();
		instantReply = SECOND.join("\n");
		expect(await storedSuggestions()).toEqual([]);
		await reply(id);
		await waitForSuggestions(SECOND);

		release();
		await reply(id);
		expect(await storedSuggestions()).toEqual(SECOND);
		expect(requestContents()).toEqual([
			"Hi",
			"Poems\nKites\nSubmarines\nTides",
			"Hi",
			"Poems\nKites\nSubmarines",
			"Hi"
		]);
	});
});
