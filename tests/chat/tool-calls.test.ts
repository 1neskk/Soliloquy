import { describe, expect, it } from "vitest";
import { segments } from "../../src/lib/chat/segments";
import { describeCall, resultPieces } from "../../src/lib/chat/tool-calls";
import type { ToolCall } from "../../src/lib/domain/types";

function call(overrides: Partial<ToolCall> = {}): ToolCall {
	return {
		id: "a",
		name: "search_documents",
		arguments: '{"query":"pets lease"}',
		at: 0,
		result: { ok: true, text: "One cat." },
		...overrides
	};
}

describe("describeCall", () => {
	const read = { name: "read_document", arguments: '{"document":"lease.pdf","part":2}' };
	const search = { name: "search_web", arguments: '{"query":"cats"}' };
	const open = { name: "read_page", arguments: '{"url":"https://nodejs.org/en/about/"}' };
	it.each([
		["a finished search", {}, 'Searched documents for "pets lease"'],
		["a finished read", read, "Read lease.pdf"],
		["a failed call", { ...read, result: { ok: false, text: "" } }, "Reading lease.pdf failed"],
		["arguments that are no JSON", { arguments: '{"query' }, "Searched documents"],
		["a finished web search", search, 'Searched the web for "cats"'],
		["a web search without a query", { ...search, arguments: "{}" }, "Searched the web"],
		["a finished page", open, "Read nodejs.org/en/about"],
		["a failed page", { ...open, result: { ok: false, text: "" } }, "Reading nodejs.org/en/about failed"],
		["a page without an address", { ...open, arguments: "{}" }, "Read a web page"],
		["an unknown tool", { name: "get_weather" }, "Called get_weather"]
	])("names %s", (_name, overrides, expected) => {
		expect(describeCall(call(overrides), false)).toBe(expected);
	});

	it("tells a running call from a stopped one", () => {
		const open = call({ result: null });
		expect(describeCall(open, true)).toBe('Searching documents for "pets lease"…');
		expect(describeCall(open, false)).toBe('Searching documents for "pets lease" stopped');

		const search = call({ name: "search_web", arguments: '{"query":"cats"}', result: null });
		expect(describeCall(search, true)).toBe('Searching the web for "cats"…');
		const page = call({ name: "read_page", arguments: '{"url":"http://a.test/b"}', result: null });
		expect(describeCall(page, true)).toBe("Reading a.test/b…");
	});
});

describe("resultPieces", () => {
	const link = (url: string) => ({ text: url, url });
	const sources = [
		{ title: "Cats", url: "https://a.test/" },
		{ title: "Dogs", url: "https://a.test/dogs" }
	];

	it("makes a link of each address of a source and keeps the text exact", () => {
		const text = "Today.\n\n[1] Cats\nhttps://a.test/\nOne cat.\n\n[2] Dogs\nhttps://a.test/dogs\n";
		const pieces = resultPieces({ ok: true, text, sources });
		expect(pieces).toEqual([
			{ text: "Today.\n\n[1] Cats\n" },
			link("https://a.test/"),
			{ text: "\nOne cat.\n\n[2] Dogs\n" },
			link("https://a.test/dogs"),
			{ text: "\n" }
		]);
		expect(pieces.map((piece) => piece.text).join("")).toBe(text);
	});

	it("leaves every other address as text", () => {
		const text = "https://b.test/\nSee https://a.test/dogs now\nhttps://a.test/dogs/2\n<b>x</b>";
		expect(resultPieces({ ok: true, text, sources })).toEqual([{ text }]);
		expect(resultPieces({ ok: true, text: "https://a.test/" })).toEqual([{ text: "https://a.test/" }]);
	});
});

describe("segments", () => {
	it("splits a reply where its calls happened, and joins calls without text between them", () => {
		const content = "Look.\n\nMore.\n \nDone.";
		const at = (offset: number, id: string) => call({ at: offset, id });
		const parts = segments({
			content,
			toolCalls: [at(0, "a"), at(5, "b"), at(5, "c"), at(13, "d"), at(15, "e")]
		});
		expect(
			parts.map((part) => (part.type === "text" ? part.text : part.calls.map((entry) => entry.id)))
		).toEqual([["a"], "Look.", ["b", "c"], "\n\nMore.\n", ["d", "e"], "Done."]);
	});

	it("gives nothing for an empty reply", () => {
		expect(segments({ content: "\n", toolCalls: [] })).toEqual([]);
	});
});
