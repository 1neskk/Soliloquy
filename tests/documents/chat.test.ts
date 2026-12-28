import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Message, ProviderId, StreamEvent, ToolResult } from "../../src/lib/domain/types";
import { PLATFORM_PROMPT } from "../../src/lib/server/chat/platform-prompt";
import { getChatRegistry } from "../../src/lib/server/chat/registry";
import { closeDatabase, getDatabase, type AppDatabase } from "../../src/lib/server/db/client";
import { createRepositories, type Repositories } from "../../src/lib/server/db/repositories";
import { splitText } from "../../src/lib/server/documents/split";
import { POST as postMessage } from "../../src/routes/api/conversations/[id]/messages/+server";

interface WireRequest {
	messages: { role: string; content: string | null }[];
	tools?: { function: { name: string; description: string } }[];
}

let dir: string;
let db: AppDatabase;
let repos: Repositories;
let server: Server;
let requests: WireRequest[];
/** What the mock model calls next. It answers with text when the list is empty. */
let calls: { name: string; arguments: object }[];
let providerId: ProviderId;
let conversationId: string;

beforeEach(async () => {
	dir = mkdtempSync(join(tmpdir(), "llm-chat-documents-"));
	process.env.DATABASE_PATH = join(dir, "test.db");
	db = getDatabase();
	repos = createRepositories(db);
	requests = [];
	calls = [];

	server = createServer((request, response) => {
		let body = "";
		request.on("data", (chunk) => (body += chunk));
		request.on("end", () => {
			const received = JSON.parse(body) as WireRequest;
			// Leaves out the request for prompt suggestions that may follow a reply.
			const isChat = received.messages[0]?.content?.startsWith(PLATFORM_PROMPT);
			if (isChat) requests.push(received);
			const call = isChat && calls.shift();
			const delta = call
				? {
						tool_calls: [
							{
								index: 0,
								id: "a",
								function: { name: call.name, arguments: JSON.stringify(call.arguments) }
							}
						]
					}
				: { content: "Answer." };
			response.end(`data: ${JSON.stringify({ choices: [{ delta }] })}\n\ndata: [DONE]\n\n`);
		});
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

	providerId = repos.providers.create({
		name: "mock",
		kind: "openai-compatible",
		baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
		enabled: true,
		apiKey: ""
	}).id;
	getChatRegistry().reload();
	conversationId = repos.conversations.create({
		title: "documents",
		model: { providerId, modelId: "mock-model" },
		systemPrompt: ""
	}).id;
});

afterEach(async () => {
	server.closeAllConnections();
	await new Promise<void>((resolve) => server.close(() => resolve()));
	closeDatabase(db);
	rmSync(dir, { recursive: true, force: true });
	delete process.env.DATABASE_PATH;
});

function save(name: string, text: string) {
	repos.documents.save(name, text.length, splitText(text));
}

async function chat(...toCall: typeof calls): Promise<StreamEvent[]> {
	calls = toCall;
	const response = await postMessage({
		request: new Request("http://localhost/api", {
			method: "POST",
			body: JSON.stringify({ content: "Question?" })
		}),
		params: { id: conversationId }
	});
	return (await response.text())
		.split("\n\n")
		.filter(Boolean)
		.map((frame) => JSON.parse(frame.slice("data: ".length)) as StreamEvent);
}

async function resultOf(name: string, args: object): Promise<ToolResult> {
	const events = await chat({ name, arguments: args });
	const event = events.find((entry) => entry.type === "tool_result");
	if (!event) throw new Error("The tool did not run");
	return event.result;
}

describe("permission to read documents", () => {
	it("offers the tools only to a permitted provider, and only when a document exists", async () => {
		await chat();
		repos.providers.setReadsDocuments(providerId, true);
		await chat();
		repos.providers.setReadsDocuments(providerId, false);
		save("lease.txt", "One cat is allowed.");
		await chat();
		repos.providers.setReadsDocuments(providerId, true);
		await chat();

		expect(requests.map((request) => request.tools?.map((tool) => tool.function.name))).toEqual([
			undefined,
			undefined,
			undefined,
			["search_documents", "read_document"]
		]);
	});

	it("keeps passages of earlier replies away once the permission is gone", async () => {
		save("lease.txt", "One cat is allowed.");
		repos.providers.setReadsDocuments(providerId, true);
		await chat({ name: "search_documents", arguments: { query: "cat" } });
		await chat();
		expect(JSON.stringify(requests.at(-1))).toContain("One cat is allowed.");

		repos.providers.setReadsDocuments(providerId, false);
		await chat();

		expect(JSON.stringify(requests.at(-1))).not.toContain("One cat");
		expect(requests.at(-1)).not.toHaveProperty("tools");
		expect(requests.at(-1)!.messages.slice(1).map((message) => message.content)).toEqual([
			"Question?",
			"Answer.",
			"Question?",
			"Answer.",
			"Question?"
		]);
	});
});

describe("document tools", () => {
	beforeEach(() => repos.providers.setReadsDocuments(providerId, true));

	it("answers from a passage and stores the call with the reply", async () => {
		save("lease.txt", `One cat is allowed.\n\n${"Rent is due. ".repeat(120)}`);
		const events = await chat({ name: "search_documents", arguments: { query: "pet cat animal" } });

		expect(events.map((event) => event.type)).toEqual(["tool_call", "tool_result", "token", "done"]);
		const text = expect.stringMatching(/^\[lease\.txt, part 1 of 2\]\nOne cat is allowed\./);
		expect(requests[1]!.messages.at(-1)).toMatchObject({ role: "tool", content: text });
		const reply = repos.messages
			.listByConversation(conversationId as Message["conversationId"])
			.at(-1);
		expect(reply).toMatchObject({
			content: "Answer.",
			toolCalls: [{ name: "search_documents", at: 0, result: { ok: true, text } }]
		});
	});

	it("returns up to six passages, each with its document", async () => {
		for (let index = 0; index < 8; index += 1) save(`note ${index}.txt`, `Cat number ${index}`);
		const { text } = await resultOf("search_documents", { query: "cat" });
		expect(text.match(/^\[note \d\.txt, part 1 of 1\]\nCat number \d$/gm)).toHaveLength(6);
	});

	it("says when nothing matches", async () => {
		save("lease.txt", "One cat is allowed.");
		for (const query of ["giraffe", "?!"]) {
			expect(await resultOf("search_documents", { query })).toEqual({
				ok: true,
				text: expect.stringMatching(/^No passage/)
			});
		}
	});

	it("names up to 50 documents, the newest first, and counts the rest", async () => {
		for (let index = 1; index <= 53; index += 1) save(`note ${index}.txt`, "text");
		await chat();
		const { description } = requests[0]!.tools![0]!.function;
		expect(description).toContain("\n- note 53.txt\n");
		expect(description).toContain("\n- note 4.txt\nand 3 more");
		expect(description).not.toContain("- note 3.txt");
	});

	it("reads a document in order from the part asked for", async () => {
		const words = Array.from({ length: 4000 }, (_, index) => `w${index}`);
		save("long.txt", words.join(" "));

		const first = await resultOf("read_document", { document: "long.txt" });
		const [, last, total] = /^\[long\.txt, parts 1 to (\d+) of (\d+)\]\nw0 w1 /.exec(first.text)!;
		expect(Number(last)).toBeLessThan(Number(total));
		expect(first.text.length).toBeGreaterThan(6000);
		expect(first.text.length).toBeLessThan(8100);
		expect(first.text.endsWith(`\n[Continue with part ${Number(last) + 1}.]`)).toBe(true);

		// A model may write the number as text.
		const rest = await resultOf("read_document", { document: "long.txt", part: `${Number(last) + 1}` });
		const read = [first, rest].map((result) => result.text.split("\n")[1]).join(" ");
		expect(words.join(" ").startsWith(read)).toBe(true);
	});

	it("says when a document has no more parts", async () => {
		save("lease.txt", "One cat is allowed.");
		expect((await resultOf("read_document", { document: "lease.txt" })).text).toBe(
			"[lease.txt, parts 1 to 1 of 1]\nOne cat is allowed.\n[End of the document. Nothing is left to read.]"
		);
	});

	it("tells the model about a part or a document that does not exist", async () => {
		save("lease.txt", "One cat is allowed.");
		expect(await resultOf("read_document", { document: "lease.txt", part: 2 })).toEqual({
			ok: false,
			text: "The last part of lease.txt is 1."
		});
		expect(await resultOf("read_document", { document: "rent.txt" })).toEqual({
			ok: false,
			text: expect.stringMatching(/no document.*"rent\.txt"[^]*- lease\.txt/)
		});
	});

	it("finds a document when the model spells an accent as two characters", async () => {
		save("locação.txt", "Um gato.");
		expect(await resultOf("read_document", { document: "locac\u0327a\u0303o.txt" })).toMatchObject({
			ok: true
		});
	});
});
