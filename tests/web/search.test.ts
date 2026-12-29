import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { searchWeb, webSearchUrl } from "../../src/lib/server/web/search";

let server: Server;
let handle: RequestListener;
let received: URL[];
const live = new AbortController().signal;

beforeEach(async () => {
	received = [];
	server = createServer((request, response) => {
		received.push(new URL(request.url!, "http://localhost"));
		handle(request, response);
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	process.env.SEARXNG_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});

afterEach(async () => {
	server.closeAllConnections();
	await new Promise<void>((resolve) => server.close(() => resolve()));
	delete process.env.SEARXNG_URL;
	vi.useRealTimers();
});

function answerWith(results: unknown[], unresponsive_engines: unknown[] = []) {
	handle = (_request, response) => {
		response.end(JSON.stringify({ query: "q", results, unresponsive_engines }));
	};
}

const page = (overrides: object = {}) => ({
	title: "Cats",
	url: "https://example.com/cats",
	content: "One cat.",
	engines: ["mojeek"],
	...overrides
});

describe("webSearchUrl", () => {
	it("is off without an address", () => {
		expect(webSearchUrl()).toMatch(/^http:/);
		process.env.SEARXNG_URL = " ";
		expect(webSearchUrl()).toBeNull();
		delete process.env.SEARXNG_URL;
		expect(webSearchUrl()).toBeNull();
	});
});

describe("searchWeb", () => {
	it("asks for JSON and returns title, address, and extract", async () => {
		answerWith([page()]);
		expect(await searchWeb("cats & dogs", live)).toEqual([
			{ title: "Cats", url: "https://example.com/cats", extract: "One cat." }
		]);
		expect(received.map((url) => url.pathname)).toEqual(["/search"]);
		expect(Object.fromEntries(received[0]!.searchParams)).toEqual({
			q: "cats & dogs",
			format: "json"
		});
	});

	it("returns at most eight results", async () => {
		answerWith(Array.from({ length: 12 }, (_, index) => page({ title: `Page ${index}` })));
		const results = await searchWeb("cats", live);
		expect(results.map((result) => result.title)).toEqual(
			Array.from({ length: 8 }, (_, index) => `Page ${index}`)
		);
	});

	it("puts each text on one line and cuts a long extract", async () => {
		answerWith([
			page({ title: " Cats\n\n[2] Fake ", content: `One\n\tcat. ${"x".repeat(500)}` }),
			page({ title: "", content: null })
		]);
		expect(await searchWeb("cats", live)).toEqual([
			{
				title: "Cats [2] Fake",
				url: "https://example.com/cats",
				extract: `One cat. ${"x".repeat(391)}`
			},
			{ title: "https://example.com/cats", url: "https://example.com/cats", extract: "" }
		]);
	});

	it("drops a result without a usable address and keeps the others", async () => {
		const junk = [
			page({ url: "http:///url?opi=89978449" }),
			page({ url: "javascript:alert(1)" }),
			page({ url: "ftp://example.com/" }),
			page({ url: "/relative" }),
			page({ url: "https://" }),
			page({ url: 3 }),
			page({ title: undefined }),
			null
		];
		answerWith([...junk, page({ url: "HTTPS://Example.com" })]);
		expect((await searchWeb("cats", live)).map((result) => result.url)).toEqual([
			"https://example.com/"
		]);
	});

	it("takes the commands of SearXNG out of a query, and leaves the rest of it alone", async () => {
		answerWith([page()]);
		await searchWeb("!!g :de <3  what is !important in C++ a:b x<y", live);
		expect(received[0]!.searchParams.get("q")).toBe("g de 3 what is important in C++ a:b x<y");
	});

	it("does not follow a redirect to another site", async () => {
		const reached: string[] = [];
		const other = createServer((request, response) => {
			reached.push(request.url!);
			response.end(JSON.stringify({ results: [page()] }));
		});
		await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", resolve));
		const { port } = other.address() as AddressInfo;
		handle = (_request, response) => {
			response.writeHead(302, { Location: `http://127.0.0.1:${port}/search?q=secret` }).end();
		};
		await expect(searchWeb("secret", live)).rejects.toThrow(/redirect/);
		expect(received).toHaveLength(1);
		expect(reached).toEqual([]);
		await new Promise<void>((resolve) => other.close(() => resolve()));
	});

	it("tells blocked engines from an empty answer", async () => {
		const blocked = [
			["google", "CAPTCHA"],
			["brave", "too many requests"]
		];
		answerWith([], blocked);
		await expect(searchWeb("cats", live)).rejects.toThrow(
			/google \(CAPTCHA\), brave \(too many requests\).*does not mean that nothing exists/
		);
		answerWith([]);
		expect(await searchWeb("cats", live)).toEqual([]);
		answerWith([page()], blocked);
		expect(await searchWeb("cats", live)).toHaveLength(1);
	});

	it.each([
		["an error status", 403, "", /status 403/],
		["a page that is no JSON", 200, "<html>", /did not send search results/],
		["other JSON", 200, "{}", /did not send search results/]
	])("reports %s", async (_name, status, body, says) => {
		handle = (_request, response) => response.writeHead(status).end(body);
		await expect(searchWeb("cats", live)).rejects.toThrow(says);
	});

	it("reports a server that is not there", async () => {
		const gone = createServer();
		await new Promise<void>((resolve) => gone.listen(0, resolve));
		const { port } = gone.address() as AddressInfo;
		await new Promise<void>((resolve) => gone.close(() => resolve()));
		for (const host of ["127.0.0.1", "localhost"]) {
			process.env.SEARXNG_URL = `http://${host}:${port}`;
			await expect(searchWeb("cats", live)).rejects.toThrow(/did not answer: .*ECONNREFUSED/);
		}
	});

	it("gives up after 15 seconds, or when the reply is stopped, and closes the connection", async () => {
		const nextConnection = () =>
			new Promise<Socket>((resolve) => (handle = (request) => resolve(request.socket)));

		const controller = new AbortController();
		let connection = nextConnection();
		const stopped = expect(searchWeb("cats", controller.signal)).rejects.toThrow("stopped");
		let socket = await connection;
		controller.abort(new Error("stopped"));
		await stopped;
		await vi.waitFor(() => expect(socket.destroyed).toBe(true));

		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		connection = nextConnection();
		const late = expect(searchWeb("cats", live)).rejects.toThrow("No answer within 15 seconds.");
		socket = await connection;
		await vi.advanceTimersByTimeAsync(15_000);
		await late;
		await vi.waitFor(() => expect(socket.destroyed).toBe(true));
	});
});
