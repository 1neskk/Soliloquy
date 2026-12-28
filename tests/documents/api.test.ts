import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DocumentInfo } from "../../src/lib/domain/types";
import { closeDatabase, getDatabase, type AppDatabase } from "../../src/lib/server/db/client";
import { createRepositories, type Repositories } from "../../src/lib/server/db/repositories";
import { GET as listDocuments } from "../../src/routes/api/documents/+server";
import {
	DELETE as deleteDocument,
	PUT as putDocument
} from "../../src/routes/api/documents/[name]/+server";
import { makePdf } from "./pdf";

let dir: string;
let db: AppDatabase;
let documents: Repositories["documents"];

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "llm-chat-documents-"));
	process.env.DATABASE_PATH = join(dir, "test.db");
	db = getDatabase();
	documents = createRepositories(db).documents;
});

afterEach(() => {
	closeDatabase(db);
	rmSync(dir, { recursive: true, force: true });
	delete process.env.DATABASE_PATH;
	vi.useRealTimers();
});

async function put(name: string, body: BodyInit, headers: Record<string, string> = {}) {
	const response = await putDocument({
		request: new Request("http://localhost/api/documents/x", {
			method: "PUT",
			headers: { "Content-Type": "application/octet-stream", ...headers },
			body
		}),
		params: { name }
	});
	return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

async function listed(): Promise<DocumentInfo[]> {
	return (await listDocuments().json()) as DocumentInfo[];
}

function found(query: string): string[] {
	return documents.search(query, 6).map((passage) => `${passage.document} ${passage.part}`);
}

describe("PUT /api/documents/[name]", () => {
	it("stores a text file, lists it, and finds its text", async () => {
		const added = await put("lease.txt", "Animais de estimação são permitidos.");

		expect(added).toEqual({
			status: 200,
			body: { name: "lease.txt", size: 39, parts: 1, createdAt: expect.any(String) }
		});
		expect(await listed()).toEqual([added.body]);
		expect(documents.search("estimacao", 6)).toEqual([
			{ document: "lease.txt", part: 1, parts: 1, text: "Animais de estimação são permitidos." }
		]);
	});

	it("reads every page of a PDF, whatever its name says", async () => {
		const pdf = makePdf([["One cat is allowed.", "Dogs are not."], ["Parking spot 14."]]);
		expect((await put("lease.txt", pdf)).body).toMatchObject({ size: pdf.length, parts: 1 });
		expect(documents.read("lease.txt", 1, 8000)[0]?.text).toMatch(
			/^One cat is allowed\.\s+Dogs are not\.\s+Parking spot 14\.\s*$/
		);
	});

	it("replaces the document of the same name", async () => {
		await put("notes.md", `Old zebra text. ${"word ".repeat(1000)}`);
		await put("other.md", "Another zebra.");
		await put("notes.md", "New giraffe text.");

		expect(found("zebra")).toEqual(["other.md 1"]);
		expect(found("giraffe")).toEqual(["notes.md 1"]);
		expect((await listed()).find((entry) => entry.name === "notes.md")?.parts).toBe(1);
		expect(await listed()).toHaveLength(2);
	});

	it("lists the newest first", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		for (const name of ["a", "b", "a"]) {
			vi.setSystemTime(Date.now() + 1000);
			await put(name, "text");
		}
		expect((await listed()).map((entry) => entry.name)).toEqual(["a", "b"]);
	});

	it("treats both spellings of an accented name as one document", async () => {
		await put("locac\u0327a\u0303o.txt", "one");
		await put("locação.txt", "two");
		expect((await listed()).map((entry) => entry.name)).toEqual(["locação.txt"]);
		expect(deleteDocument({ params: { name: "locac\u0327a\u0303o.txt" } }).status).toBe(204);
	});

	const latin1 = new Uint8Array([0x63, 0x61, 0x66, 0xe9]);
	it.each([
		["a scan", makePdf([[]]), 422, /no text/],
		["a damaged PDF", "%PDF-1.4 garbage", 422, /can't be read/],
		["an empty file", "", 422, /no text/],
		["a blank file", " \n\t\n", 422, /no text/],
		["another encoding", latin1, 415, /neither a PDF nor UTF-8/],
		["a file with NUL", "PK\u0003\u0004\0\0", 415, /neither a PDF nor UTF-8/],
		["a file over 20 MB", new Uint8Array(20 * 1024 * 1024 + 1).fill(97), 413, /larger than 20 MB/]
	])("refuses %s and keeps the stored document", async (_name, body, status, message) => {
		await put("lease.pdf", "One cat.");
		const refused = await put("lease.pdf", body);
		expect(refused.status).toBe(status);
		expect(refused.body.error).toMatch(message);
		expect(found("cat")).toEqual(["lease.pdf 1"]);
	});

	it("refuses a file by its declared size, before it reads the body", async () => {
		const unread = new ReadableStream({
			pull() {
				throw new Error("The body was read");
			}
		});
		const response = await putDocument({
			request: new Request("http://localhost/api/documents/x", {
				method: "PUT",
				headers: { "Content-Length": String(500 * 1024 * 1024) },
				body: unread,
				duplex: "half"
			} as RequestInit),
			params: { name: "huge.txt" }
		});
		expect(response.status).toBe(413);
	});

	it("takes a file of exactly 20 MB", async () => {
		const body = new Uint8Array(20 * 1024 * 1024).fill(97);
		expect((await put("large.txt", body)).status).toBe(200);
	});

	it.each([
		["blank", "  "],
		["too long", "x".repeat(256)],
		["with a line break", "a\nb"]
	])("refuses a name that is %s", async (_name, name) => {
		expect((await put(name, "text")).status).toBe(400);
		expect(await listed()).toEqual([]);
	});

	it("trims the name and allows 255 characters", async () => {
		expect((await put(` ${"x".repeat(255)} `, "text")).body.name).toBe("x".repeat(255));
	});
});

describe("DELETE /api/documents/[name]", () => {
	it("removes the document and its text, and nothing else", async () => {
		await put("a.txt", "zebra");
		await put("b.txt", "zebra");

		expect(deleteDocument({ params: { name: "a.txt" } }).status).toBe(204);

		expect((await listed()).map((entry) => entry.name)).toEqual(["b.txt"]);
		expect(found("zebra")).toEqual(["b.txt 1"]);
		expect(deleteDocument({ params: { name: "a.txt" } }).status).toBe(404);
	});
});

describe("document search", () => {
	it.each([
		['"', []],
		['cat" OR "dog', ["pets.txt 1"]],
		["NEAR(cat dog)", ["pets.txt 1"]],
		["cat*", ["pets.txt 1"]],
		["ca*", []],
		["cat AND unicorn", ["pets.txt 1"]],
		["NOT cat", ["pets.txt 1"]],
		["content:cat", ["pets.txt 1"]],
		["(cat", ["pets.txt 1"]],
		["^cat - + : {}", ["pets.txt 1"]],
		["estimac\u0327a\u0303o", ["animais.txt 1"]],
		["'; DROP TABLE passages; --", []],
		["_", []],
		["\u0301", []],
		["", []]
	])("takes %j as plain words", async (query, expected) => {
		await put("pets.txt", "A cat lives here.");
		await put("cars.txt", "Parking spot 14.");
		await put("animais.txt", "Animais de estimação");
		expect(found(query)).toEqual(expected);
	});

	it("puts the passage with more of the words first and stops at the limit", async () => {
		await put("one.txt", "The cat sleeps in the sun all day.");
		await put("both.txt", "The cat and the lease of the flat.");
		for (let index = 0; index < 5; index += 1) await put(`filler ${index}`, "The cat eats.");

		expect(found("lease cat")[0]).toBe("both.txt 1");
		expect(documents.search("cat", 6)).toHaveLength(6);
	});

	it("matches other forms of a word", async () => {
		await put("pets.txt", "Tenants were parking bicycles.");
		expect(found("tenant parked bicycle")).toEqual(["pets.txt 1"]);
	});

	it("reads parts in order from the one asked for, within the length", async () => {
		await put("long.txt", "word ".repeat(2000));
		const from = (part: number, length: number) =>
			documents.read("long.txt", part, length).map((passage) => passage.part);
		expect(from(1, 3600)).toEqual([1, 2, 3]);
		expect(from(8, 3600)).toEqual([8, 9]);
		expect(from(10, 3600)).toEqual([]);
		expect(documents.read("missing.txt", 1, 3600)).toEqual([]);
	});
});
