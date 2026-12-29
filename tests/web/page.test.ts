import { createServer, type RequestListener, type Server, type ServerResponse } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import os from "node:os";
import { Readable } from "node:stream";
import { brotliCompressSync, createGzip, gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { admit, readPage } from "../../src/lib/server/web/page";

/** A resolver that knows one name. */
const names = (...addresses: string[]) => async () =>
	addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));

const NOT_PUBLIC = /not on the public internet/;

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe("admit", () => {
	// The networks of the machine that runs the tests must not decide.
	beforeEach(() => void vi.spyOn(os, "networkInterfaces").mockReturnValue({}));

	it.each([
		["0.1.2.3", "1.1.1.1"],
		["10.1.2.3", "11.1.2.3"],
		["100.64.0.1", "100.63.255.254"],
		["100.127.255.254", "100.128.0.1"],
		["127.0.0.2", "126.0.0.2"],
		["169.254.169.254", "169.253.169.254"],
		["172.16.0.1", "172.15.0.1"],
		["172.31.255.254", "172.32.0.1"],
		["192.0.0.8", "192.0.1.8"],
		["192.0.2.1", "192.0.3.1"],
		["192.88.99.1", "192.88.98.1"],
		["192.168.1.1", "192.169.1.1"],
		["198.19.0.1", "198.20.0.1"],
		["198.51.100.7", "198.51.101.7"],
		["203.0.113.9", "203.0.112.9"],
		["224.0.0.1", "223.255.255.1"],
		["255.255.255.255", "8.8.8.8"],
		["2001:0:1::1", "2001:200::1"],
		["2001:db8::1", "2001:db9::1"],
		["2002:7f00:1::1", "2003::1"],
		["3fff::1", "3ffe::1"],
		["4000::1", "2606:4700::1111"],
		["::1", "2a00:1450::1"]
	])("refuses %s and admits its neighbor %s", async (refused, admitted) => {
		const literal = (address: string) =>
			new URL(address.includes(":") ? `http://[${address}]/` : `http://${address}/`);
		await expect(admit(literal(refused))).rejects.toThrow(NOT_PUBLIC);
		await expect(admit(new URL("http://site.test/"), names(refused))).rejects.toThrow(NOT_PUBLIC);

		const connectTo = { address: admitted, family: admitted.includes(":") ? 6 : 4 };
		expect(await admit(literal(admitted))).toEqual(connectTo);
		expect(await admit(new URL("https://site.test/"), names(admitted))).toEqual(connectTo);
	});

	it.each([
		"http://localhost/",
		"http://localhost./",
		"http://127.1/",
		"http://0x7f000001/",
		"http://2130706433/",
		"http://[::]/",
		"http://[::ffff:127.0.0.1]/",
		"http://[::ffff:8.8.8.8]/",
		"http://[64:ff9b::7f00:1]/",
		"http://[fc00::1]/",
		"http://[fd7a:115c:a1e0::1]/",
		"http://[fe80::1]/",
		"http://[ff02::1]/"
	])("refuses %s", async (url) => {
		await expect(admit(new URL(url))).rejects.toThrow(NOT_PUBLIC);
	});

	it("refuses a name when any of its addresses is private, or when it has none", async () => {
		const url = new URL("http://site.test/");
		await expect(admit(url, names("8.8.8.8", "192.168.1.1"))).rejects.toThrow(NOT_PUBLIC);
		await expect(admit(url, names("8.8.8.8", "::1"))).rejects.toThrow(NOT_PUBLIC);
		await expect(admit(url, names())).rejects.toThrow(NOT_PUBLIC);
		expect(await admit(url, names("8.8.8.8", "2606:4700::1111"))).toEqual({
			address: "8.8.8.8",
			family: 4
		});
	});

	it.each(["64", "128"])("refuses the home network when the interface has a /%s", async (prefix) => {
		const entry = { netmask: "", mac: "", internal: false };
		vi.spyOn(os, "networkInterfaces").mockReturnValue({
			lo: [
				{ ...entry, address: "127.0.0.1", family: "IPv4", cidr: "127.0.0.1/8" },
				{ ...entry, address: "::1", family: "IPv6", cidr: "::1/128", scopeid: 0 }
			],
			home: [
				{
					...entry,
					address: "2a02:8071:1:2::5",
					family: "IPv6",
					cidr: `2a02:8071:1:2::5/${prefix}`,
					scopeid: 0
				},
				{ ...entry, address: "8.8.8.5", family: "IPv4", cidr: "8.8.8.5/29" }
			]
		});
		for (const own of ["[2a02:8071:1:2::5]", "[2a02:8071:1:2::99]", "[2a02:8071:1:ff::1]", "8.8.8.1"]) {
			await expect(admit(new URL(`http://${own}/`))).rejects.toThrow(NOT_PUBLIC);
		}
		expect(await admit(new URL("http://[2a02:8071:1:100::1]/"))).toMatchObject({ family: 6 });
		expect(await admit(new URL("http://8.8.8.8/"))).toMatchObject({ family: 4 });
	});

	it("refuses other schemes, other ports, and credentials, whatever the name leads to", async () => {
		const anywhere = names("8.8.8.8");
		for (const url of ["ftp://site.test/", "file:///etc/passwd", "gopher://site.test/"]) {
			await expect(admit(new URL(url), anywhere)).rejects.toThrow(/http and https/);
		}
		for (const url of ["http://site.test:3000/", "http://site.test:443/", "https://site.test:80/"]) {
			await expect(admit(new URL(url), anywhere)).rejects.toThrow(/default port/);
		}
		for (const url of ["http://me@site.test/", "http://:secret@site.test/"]) {
			await expect(admit(new URL(url), anywhere)).rejects.toThrow(/password/);
		}
		for (const url of ["http://site.test:80/", "https://site.test:443/"]) {
			expect(await admit(new URL(url), anywhere)).toEqual({ address: "8.8.8.8", family: 4 });
		}
	});
});

describe("readPage", () => {
	let server: Server;
	let handle: RequestListener;
	/** What reached the server, as "host path". */
	let received: string[];
	let origin: string;

	/** Admits every name and leads it to the test server. */
	const gate = vi.fn(async (url: URL) => {
		if (url.hostname === "refused.test") throw new Error("refused");
		return { address: "127.0.0.1", family: 4 };
	});
	const live = new AbortController().signal;
	const read = (path = "/", signal = live) => readPage(`${origin}${path}`, signal, gate);

	beforeEach(async () => {
		gate.mockClear();
		received = [];
		server = createServer((request, response) => {
			received.push(`${request.headers.host?.split(":")[0]} ${request.url}`);
			handle(request, response);
		});
		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
		// The name exists nowhere, so only the address from the gate can lead to the server.
		origin = `http://site.invalid:${(server.address() as AddressInfo).port}`;
	});

	afterEach(async () => {
		server.closeAllConnections();
		await new Promise<void>((resolve) => server.close(() => resolve()));
	});

	const answer =
		(type: string, body: string | Buffer, headers: Record<string, string> = {}): RequestListener =>
		(_request, response) => {
			response.writeHead(200, { ...(type ? { "Content-Type": type } : {}), ...headers });
			response.end(body);
		};

	/** The server end of the next connection. The server leaves the request unfinished. */
	const nextConnection = (start: (response: ServerResponse) => void = () => {}) =>
		new Promise<Socket>((resolve) => {
			handle = (request, response) => {
				start(response);
				resolve(request.socket);
			};
		});

	it("connects to the address from the gate and asks for the page by its name", async () => {
		handle = answer("text/html; charset=utf-8", "<title>Cats</title><p>One cat.</p>");
		expect(await read("/a?b=c#part")).toEqual({
			url: `${origin}/a?b=c`,
			title: "Cats",
			text: "One cat."
		});
		expect(received).toEqual(["site.invalid /a?b=c"]);
	});

	it("does not open a page that the gate refuses", async () => {
		handle = answer("text/plain", "secret");
		await expect(readPage(origin.replace("site.invalid", "127.0.0.1"), live)).rejects.toThrow(
			/default port/
		);
		await expect(
			readPage(origin.replace("site.invalid", "refused.test"), live, gate)
		).rejects.toThrow("refused");
		expect(received).toEqual([]);
	});

	it("follows redirects through the gate, and says nothing about where it came from", async () => {
		const seen: unknown[] = [];
		handle = (request, response) => {
			const { cookie, referer, "user-agent": agent, "accept-encoding": encoding } = request.headers;
			seen.push({ cookie, referer, agent, encoding });
			if (request.url === "/end") return answer("text/plain", "The end")(request, response);
			const location = request.url === "/" ? "/next" : `${origin.replace("site", "other")}/end`;
			response.writeHead(302, { Location: location, "Set-Cookie": "id=1" }).end("ignored");
		};
		expect(await read()).toMatchObject({
			url: `${origin.replace("site", "other")}/end`,
			text: "The end"
		});
		expect(received).toEqual(["site.invalid /", "site.invalid /next", "other.invalid /end"]);
		expect(gate).toHaveBeenCalledTimes(3);
		expect(seen).toEqual(
			Array(3).fill({ agent: "Mozilla/5.0 (compatible; page reader)", encoding: "gzip, br" })
		);
	});

	it("stops at a redirect that the gate refuses, before the server there gets a request", async () => {
		handle = (_request, response) => {
			response.writeHead(302, { Location: origin.replace("site.invalid", "refused.test") }).end();
		};
		await expect(read()).rejects.toThrow("refused");
		expect(received).toEqual(["site.invalid /"]);
	});

	it("follows five redirects and no more", async () => {
		handle = (request, response) => {
			const left = Number(request.url!.slice(1));
			if (left === 0) return answer("text/plain", "The end")(request, response);
			response.writeHead(307, { Location: `/${left - 1}` }).end();
		};
		expect(await read("/5")).toMatchObject({ text: "The end" });
		received = [];
		await expect(read("/6")).rejects.toThrow(/more than 5/);
		expect(received).toHaveLength(6);
	});

	it.each([
		["gzip", gzipSync],
		["br", brotliCompressSync]
	])("reads a page encoded with %s", async (encoding, compress) => {
		handle = answer("text/html", compress("<p>One cat.</p>"), { "Content-Encoding": encoding });
		expect((await read()).text).toBe("One cat.");
	});

	it("stops reading at 2 MB of decoded text and closes the connection", async () => {
		const endless = function* () {
			for (;;) yield Buffer.alloc(1024 * 1024, "a");
		};
		const closed = new Promise((resolve) => {
			handle = (_request, response) => {
				response.writeHead(200, { "Content-Type": "text/plain", "Content-Encoding": "gzip" });
				const body = Readable.from(endless()).pipe(createGzip());
				body.pipe(response);
				response.on("close", () => {
					body.destroy();
					resolve(true);
				});
			};
		});
		expect((await read()).text).toHaveLength(2 * 1024 * 1024);
		expect(await closed).toBe(true);
	});

	it("reads a page of 400,000 nested elements in under two seconds", async () => {
		handle = answer("text/html", `<p>One cat.</p>${"<div>".repeat(400_000)}`);
		const startedAt = performance.now();
		expect((await read()).text).toBe("One cat.");
		expect(performance.now() - startedAt).toBeLessThan(2000);
	});

	it.each([
		["the header", "text/plain; charset=windows-1252", [0xe9], "é"],
		["a quoted header", 'text/plain; charset="iso-8859-2"', [0xb1], "ą"],
		["a meta tag", "text/html", [..."<meta charset='shift_jis'>"].map(ord).concat(0x94, 0x4c), "猫"],
		[
			"an old meta tag",
			"text/html",
			[..."<meta http-equiv=content-type content='text/html; charset=latin1'>"].map(ord).concat(0xe9),
			"é"
		],
		["an unknown name", "text/plain; charset=nope", [0xc3, 0xa9], "é"],
		["nothing", "text/plain", [0xc3, 0xa9], "é"]
	])("takes the character set from %s", async (_name, type, bytes, expected) => {
		handle = answer(type, Buffer.from(bytes));
		expect((await read()).text).toBe(expected);
	});

	it.each(["application/json", "text/csv", "TEXT/Markdown; charset=utf-8"])(
		"returns %s as it is",
		async (type) => {
			handle = answer(type, '{"a": "<b>1</b>"}\n');
			expect(await read()).toMatchObject({ title: "", text: '{"a": "<b>1</b>"}' });
		}
	);

	it.each([
		["a file that is no text", answer("application/pdf", "%PDF"), /application\/pdf/],
		["a file without a type", answer("", "x"), /unknown type/],
		["an encoding nobody asked for", answer("text/plain", "x", { "Content-Encoding": "zstd" }), /zstd/],
		["a missing page", ((_, response) => response.writeHead(404).end()) as RequestListener, /404/]
	])("says what came back for %s", async (_name, listener, says) => {
		handle = listener;
		await expect(read()).rejects.toThrow(says);
	});

	it("closes the connection of a page that it does not read to the end", async () => {
		const connection = nextConnection((response) => {
			response.writeHead(404, { "Content-Type": "text/plain" }).write("Not here, and more to come");
		});
		await expect(read()).rejects.toThrow(/404/);
		const socket = await connection;
		await vi.waitFor(() => expect(socket.destroyed).toBe(true));
	});

	it.each([
		["before the headers", false],
		["in the middle of the page", true]
	])("gives up after ten seconds %s and closes the connection", async (_name, started) => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		const connection = nextConnection((response) => {
			if (started) response.writeHead(200, { "Content-Type": "text/plain" }).write("One");
		});
		const failed = expect(read()).rejects.toThrow("No answer within 10 seconds.");
		const socket = await connection;
		await vi.advanceTimersByTimeAsync(10_000);
		await failed;
		await vi.waitFor(() => expect(socket.destroyed).toBe(true));
	});

	it("gives up on a name that takes too long to resolve", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		const failed = expect(readPage(origin, live, () => new Promise(() => {}))).rejects.toThrow(
			/10 seconds/
		);
		await vi.advanceTimersByTimeAsync(10_000);
		await failed;
	});

	it("closes the connection when the reply is stopped", async () => {
		const controller = new AbortController();
		const connection = nextConnection();
		const failed = expect(read("/", controller.signal)).rejects.toThrow("stopped");
		const socket = await connection;
		controller.abort(new Error("stopped"));
		await failed;
		await vi.waitFor(() => expect(socket.destroyed).toBe(true));
	});
});

function ord(character: string): number {
	return character.charCodeAt(0);
}
