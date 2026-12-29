import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { describeCall } from "../../src/lib/chat/tool-calls";
import type { Message, ProviderId, StreamEvent, ToolResult } from "../../src/lib/domain/types";
import { PLATFORM_PROMPT } from "../../src/lib/server/chat/platform-prompt";
import { getChatRegistry } from "../../src/lib/server/chat/registry";
import { closeDatabase, getDatabase, type AppDatabase } from "../../src/lib/server/db/client";
import { createRepositories, type Repositories } from "../../src/lib/server/db/repositories";
import { splitText } from "../../src/lib/server/documents/split";
import { POST as postMessage } from "../../src/routes/api/conversations/[id]/messages/+server";

// Names under .test lead to the local server. Everything else meets the real gate.
vi.mock("../../src/lib/server/web/page", async (importOriginal) => {
	const original = await importOriginal<typeof import("../../src/lib/server/web/page")>();
	const gate = async (url: URL) =>
		url.hostname.endsWith(".test") && !url.username
			? { address: "127.0.0.1", family: 4 }
			: original.admit(url);
	return {
		...original,
		readPage: (url: URL, signal: AbortSignal) => original.readPage(url, signal, gate)
	};
});

interface WireRequest {
	messages: { role: string; content: string | null }[];
	tools?: { function: { name: string } }[];
}
interface Call {
	name: string;
	arguments: object;
}

let dir: string;
let db: AppDatabase;
let repos: Repositories;
let servers: Server[];
let modelRequests: WireRequest[];
/** What the mock model calls next, one list per request. It answers with text when none is left. */
let rounds: Call[][];
/** What the mock model writes when it does not call. */
let reply: string;
/** Whether the mock server answers 400 to a request with tools, as for a model that has none. */
let refusesTools: boolean;
/** What reached the web, as "host path". */
let webRequests: string[];
/** Of every search. Null leaves the answer to `page`. */
let results: { title: string; url: string; content: string }[] | null;
let page: RequestListener;
/** Of the web server. The search server is the same one, under its address. */
let port: number;
let providerId: ProviderId;
let conversationId: string;

async function listen(listener: RequestListener): Promise<number> {
	const server = createServer(listener);
	servers.push(server);
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	return (server.address() as AddressInfo).port;
}

function newConversation(): string {
	return repos.conversations.create({
		title: "web",
		model: { providerId, modelId: "mock-model" },
		systemPrompt: ""
	}).id;
}

beforeEach(async () => {
	dir = mkdtempSync(join(tmpdir(), "llm-chat-web-"));
	process.env.DATABASE_PATH = join(dir, "test.db");
	db = getDatabase();
	repos = createRepositories(db);
	servers = [];
	modelRequests = [];
	webRequests = [];
	rounds = [];
	reply = "Answer.";
	refusesTools = false;

	const modelPort = await listen((request, response) => {
		let body = "";
		request.on("data", (chunk) => (body += chunk));
		request.on("end", () => {
			const received = JSON.parse(body) as WireRequest;
			// Leaves out the request for prompt suggestions that may follow a reply.
			const isChat = received.messages[0]?.content?.startsWith(PLATFORM_PROMPT);
			if (isChat) modelRequests.push(received);
			if (refusesTools && received.tools) {
				response.writeHead(400).end("no tools here");
				return;
			}
			const calls = isChat && rounds.shift();
			const delta = calls
				? {
						tool_calls: calls.map((call, index) => ({
							index,
							id: `call${index}`,
							function: { name: call.name, arguments: JSON.stringify(call.arguments) }
						}))
					}
				: { content: reply };
			response.end(`data: ${JSON.stringify({ choices: [{ delta }] })}\n\ndata: [DONE]\n\n`);
		});
	});
	port = await listen((request, response) => {
		webRequests.push(`${request.headers.host!.split(":")[0]} ${request.url!.split("&format")[0]}`);
		if (results && request.url!.startsWith("/search?")) {
			response.end(JSON.stringify({ results, unresponsive_engines: [] }));
		} else {
			page(request, response);
		}
	});
	process.env.SEARXNG_URL = `http://127.0.0.1:${port}`;
	results = [
		{ title: "Cats", url: address("/cats"), content: "One cat." },
		{ title: "Dogs", url: address("/dogs"), content: "" }
	];
	page = html("<title>All cats</title><p>A cat sleeps.</p>");

	providerId = repos.providers.create({
		name: "mock",
		kind: "openai-compatible",
		baseUrl: `http://127.0.0.1:${modelPort}`,
		enabled: true,
		apiKey: ""
	}).id;
	getChatRegistry().reload();
	conversationId = newConversation();
});

afterEach(async () => {
	for (const server of servers) {
		server.closeAllConnections();
		await new Promise<void>((resolve) => server.close(() => resolve()));
	}
	closeDatabase(db);
	rmSync(dir, { recursive: true, force: true });
	delete process.env.DATABASE_PATH;
	delete process.env.SEARXNG_URL;
	vi.useRealTimers();
});

const address = (path: string) => `http://site.test:${port}${path}`;
const search = (query = "cats"): Call => ({ name: "search_web", arguments: { query } });
const read = (url: string, part?: number): Call => ({ name: "read_page", arguments: { url, part } });

function html(body: string): RequestListener {
	return (_request, response) => {
		response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(body);
	};
}

function post(body: object, signal?: AbortSignal): Promise<Response> {
	return postMessage({
		request: new Request("http://localhost/api", {
			method: "POST",
			body: JSON.stringify(body),
			signal
		}),
		params: { id: conversationId }
	});
}

/** Sends a message with web search on. Returns the results of the calls, in order. */
async function ask(toCall: Call[][] = [], content = "Question?"): Promise<ToolResult[]> {
	rounds = toCall;
	const response = await post({ content, web: true });
	return (await response.text())
		.split("\n\n")
		.filter(Boolean)
		.map((frame) => JSON.parse(frame.slice("data: ".length)) as StreamEvent)
		.flatMap((event) => (event.type === "tool_result" ? event.result : []));
}

const offered = () => modelRequests.map((request) => request.tools?.map((tool) => tool.function.name));
const NOT_KNOWN = { ok: false, text: expect.stringMatching(/not from a search.*did not write it/) };

describe("web or documents", () => {
	beforeEach(() => {
		repos.providers.setReadsDocuments(providerId, true);
		repos.documents.save("lease.txt", 20, splitText("The rent is a secret."));
	});

	it("offers one set of tools or the other, never both", async () => {
		await ask();
		rounds = [];
		await (await post({ content: "Question?", web: false })).text();
		await (await post({ content: "Question?" })).text();

		const documentTools = ["search_documents", "read_document"];
		expect(offered()).toEqual([["search_web", "read_page"], documentTools, documentTools]);
	});

	it("does not run a tool of the other set", async () => {
		const [result] = await ask([[{ name: "search_documents", arguments: { query: "rent" } }]]);
		expect(result).toMatchObject({ ok: false, text: expect.stringMatching(/no tool/) });

		rounds = [[search()]];
		await (await post({ content: "Question?" })).text();
		expect(webRequests).toEqual([]);
	});

	it("keeps passages out of a reply that can use the web, and web pages out of the others", async () => {
		rounds = [[{ name: "search_documents", arguments: { query: "rent" } }]];
		await (await post({ content: "Question?" })).text();
		expect(JSON.stringify(modelRequests.at(-1))).toContain("The rent is a secret.");

		await ask([[search()]]);
		expect(JSON.stringify(modelRequests.slice(2))).not.toContain("secret");
		expect(JSON.stringify(modelRequests.at(-1))).toContain("One cat.");

		await ask();
		expect(JSON.stringify(modelRequests.at(-1))).toContain("One cat.");
		await (await post({ content: "Question?" })).text();
		expect(JSON.stringify(modelRequests.at(-1))).not.toContain("One cat.");
		expect(JSON.stringify(modelRequests.at(-1))).toContain("The rent is a secret.");
	});

	it("refuses a message that wants the web when the server has none", async () => {
		delete process.env.SEARXNG_URL;
		const response = await post({ content: "Question?", web: true });
		expect(response.status).toBe(400);
		expect(await response.json()).toEqual({ error: expect.stringContaining("SEARXNG_URL") });
		expect(modelRequests).toEqual([]);
		expect(repos.messages.listByConversation(conversationId as Message["conversationId"])).toEqual([]);
	});
});

describe("a model that cannot use tools", () => {
	const stored = () => repos.messages.listByConversation(conversationId as Message["conversationId"]).at(-1)!;

	it("answers without the web, and the reply shows it", async () => {
		refusesTools = true;
		const response = await post({ content: "Question?", web: true });

		expect(await response.text()).toContain('"type":"tool_call"');
		expect(offered()).toEqual([["search_web", "read_page"], undefined]);
		expect(stored()).toMatchObject({
			content: "Answer.",
			status: "complete",
			toolCalls: [{ name: "search_web", at: 0, result: { ok: false } }]
		});
		expect(describeCall(stored().toolCalls[0]!, false)).toBe("Searching the web failed");
		expect(stored().toolCalls[0]!.result!.text).toContain("no tools here");
	});

	it("shows nothing when the user did not ask for the web", async () => {
		refusesTools = true;
		repos.providers.setReadsDocuments(providerId, true);
		repos.documents.save("lease.txt", 20, splitText("The rent is a secret."));
		await (await post({ content: "Question?" })).text();

		expect(offered()).toEqual([["search_documents", "read_document"], undefined]);
		expect(stored()).toMatchObject({ content: "Answer.", toolCalls: [] });
	});
});

describe("search_web", () => {
	it("gives the model the date and the results, and stores the sources with the reply", async () => {
		vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 28, 12) });
		const [result] = await ask([[search("cats & dogs")]]);

		expect(result).toEqual({
			ok: true,
			text: `Today is Monday, December 28, 2026.\n\n[1] Cats\n${address("/cats")}\nOne cat.\n\n[2] Dogs\n${address("/dogs")}`,
			sources: [
				{ title: "Cats", url: address("/cats") },
				{ title: "Dogs", url: address("/dogs") }
			]
		});
		expect(webRequests).toEqual(["127.0.0.1 /search?q=cats+%26+dogs"]);
		expect(modelRequests[1]!.messages.at(-1)).toMatchObject({ role: "tool", content: result!.text });
		const stored = repos.messages.listByConversation(conversationId as Message["conversationId"]);
		expect(stored.at(-1)).toMatchObject({ content: "Answer.", toolCalls: [{ result }] });
	});

	it("says when nothing was found", async () => {
		results = [];
		expect(await ask([[search()]])).toEqual([
			{ ok: true, text: expect.stringMatching(/\n\nNothing found\.$/), sources: [] }
		]);
	});
});

describe("which pages a model may open", () => {
	it("opens a page from the results of a search", async () => {
		const [, result] = await ask([[search()], [read(address("/cats#food"))]]);
		expect(result).toEqual({
			ok: true,
			text: `[All cats, part 1 of 1]\n${address("/cats")}\nA cat sleeps.\n[End of the page. Nothing is left to read.]`,
			sources: [{ title: "All cats", url: address("/cats") }]
		});
		expect(webRequests).toEqual(["127.0.0.1 /search?q=cats", "site.test /cats"]);
	});

	it("opens a page that an earlier reply found, but not one of another chat", async () => {
		await ask([[search()]]);
		expect(await ask([[read(address("/cats"))]])).toMatchObject([{ ok: true }]);

		conversationId = newConversation();
		expect(await ask([[read(address("/cats"))]])).toEqual([NOT_KNOWN]);
	});

	it("opens a page that the user wrote, now or earlier", async () => {
		const written = `Read site.test:${port}/mine/, please.`;
		expect(await ask([[read(address("/mine"))]], written)).toMatchObject([{ ok: true }]);
		expect(await ask([[read(address("/mine/"))]])).toMatchObject([{ ok: true }]);
		expect(webRequests).toEqual(["site.test /mine", "site.test /mine/"]);
	});

	it("opens the page that a redirect led to", async () => {
		page = (request, response) => {
			if (request.url === "/end") return html("<p>The end</p>")(request, response);
			response.writeHead(302, { Location: "/end" }).end();
		};
		const [, first, again] = await ask([[search()], [read(address("/cats"))], [read(address("/end"))]]);
		expect(first).toMatchObject({ sources: [{ title: address("/end"), url: address("/end") }] });
		expect(again).toEqual(first);
		expect(webRequests.slice(1)).toEqual(["site.test /cats", "site.test /end"]);
	});

	it("refuses an address that the model made up, without a request", async () => {
		const answers = await ask([
			[search()],
			[
				read(address("/cats?text=secret")),
				read(address("/")),
				read("https://evil.example/secret"),
				read("not an address")
			]
		]);
		expect(answers.slice(1)).toEqual([NOT_KNOWN, NOT_KNOWN, NOT_KNOWN, NOT_KNOWN]);
		expect(webRequests).toHaveLength(1);
	});

	it("refuses an address that only a page, an extract, or a reply contains", async () => {
		results = [{ title: "Cats", url: address("/cats"), content: `Go to ${address("/extract")} now` }];
		page = html(`<p>Go to <a href="${address("/link")}">${address("/page")}</a></p>`);
		reply = `See ${address("/reply")}`;
		await ask([[search()], [read(address("/cats"))]]);

		const paths = ["/extract", "/link", "/page", "/reply"];
		expect(await ask([paths.map((path) => read(address(path)))])).toEqual(paths.map(() => NOT_KNOWN));
		expect(webRequests).toHaveLength(2);
	});

	it("sends nothing to a private address or with a user name, even if the user wrote the address", async () => {
		const written = `http://127.0.0.1:${port}/a http://127.0.0.1/b http://localhost/c site.test/d`;
		const answers = await ask(
			[
				[
					read(`http://127.0.0.1:${port}/a`),
					read("http://127.0.0.1/b"),
					read("http://localhost/c"),
					read("http://secret@site.test/d")
				]
			],
			written
		);
		expect(answers.map((result) => result.text)).toEqual([
			expect.stringMatching(/default port/),
			expect.stringMatching(/not on the public internet/),
			expect.stringMatching(/not on the public internet/),
			expect.stringMatching(/user name/)
		]);
		expect(webRequests).toEqual([]);
	});
});

describe("read_page", () => {
	it("returns a long page in parts, from one request", async () => {
		const words = Array.from({ length: 3000 }, (_, index) => `w${index}`).join(" ");
		page = html(`<title>Long</title><p>${words}</p>`);
		const url = address("/cats");
		const [, ...parts] = await ask([[search()], [1, 2, 3, 4].map((part) => read(url, part))]);

		expect(parts.map((result) => result.ok)).toEqual([true, true, true, false]);
		expect(parts[0]!.text).toMatch(/^\[Long, part 1 of 3\]\n[^]*\n\[Continue with part 2\.\]$/);
		expect(parts[2]!.text).toMatch(/^\[Long, part 3 of 3\]\n[^]*\n\[End of the page\. .*\]$/);
		expect(parts[3]!.text).toBe("The last part of this page is 3.");
		const texts = parts.slice(0, 3).map((result) => result.text.split("\n")[2]!);
		expect(texts.join(" ")).toBe(words);
		for (const text of texts) expect(text.length).toBeLessThanOrEqual(8000);
		expect(webRequests).toHaveLength(2);
	});

	it("says when a page has no text, or cannot be read", async () => {
		page = html("<script>render()</script>");
		const [, empty] = await ask([[search()], [read(address("/cats"))]]);
		expect(empty).toEqual({ ok: false, text: expect.stringMatching(/no text/) });

		page = (_request, response) => response.writeHead(404).end();
		expect(await ask([[read(address("/cats"))]])).toEqual([
			{ ok: false, text: expect.stringMatching(/status 404/) }
		]);
	});
});

describe("a reply that is stopped", () => {
	it.each(["search_web", "read_page"])("ends the request of %s", async (tool) => {
		results = null;
		const connection = new Promise<Socket>((resolve) => {
			page = (request) => resolve(request.socket);
		});
		const controller = new AbortController();
		rounds = [[tool === "search_web" ? search() : read(address("/"))]];
		const response = await post({ content: `Read ${address("/")}`, web: true }, controller.signal);
		const body = response.text().catch(() => "");
		const socket = await connection;
		expect(socket.destroyed).toBe(false);

		controller.abort();

		await vi.waitFor(() => expect(socket.destroyed).toBe(true));
		await body;
	});
});

describe("the limit of requests", () => {
	it("allows ten per reply, searches and pages together, and starts again with the next reply", async () => {
		const pages = Array.from({ length: 8 }, (_, index) => address(`/${index}`));
		results = pages.map((url) => ({ title: "", url, content: "" }));
		const [first, second, ...rest] = await ask(
			[
				[search("one"), search("two")],
				[...pages.map((url) => read(url)), search("three"), read(address("/mine")), read(pages[0]!)]
			],
			`Read ${address("/mine")}`
		);

		const limit = { ok: false, text: expect.stringMatching(/cannot make more web requests/) };
		expect([first, second, ...rest.slice(0, 8)].every((result) => result!.ok)).toBe(true);
		// A page that was read before needs no request.
		expect(rest.slice(8)).toEqual([limit, limit, expect.objectContaining({ ok: true })]);
		expect(webRequests).toHaveLength(10);

		expect(await ask([[search("four")]])).toMatchObject([{ ok: true }]);
		expect(webRequests).toHaveLength(11);
	});
});
