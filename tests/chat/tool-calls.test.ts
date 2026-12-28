import { describe, expect, it } from "vitest";
import { segments } from "../../src/lib/chat/segments";
import { describeCall } from "../../src/lib/chat/tool-calls";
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
	it.each([
		["a finished search", {}, 'Searched documents for "pets lease"'],
		["a finished read", read, "Read lease.pdf"],
		["a failed call", { ...read, result: { ok: false, text: "" } }, "Reading lease.pdf failed"],
		["arguments that are no JSON", { arguments: '{"query' }, "Searched documents"],
		["an unknown tool", { name: "get_weather" }, "Called get_weather"]
	])("names %s", (_name, overrides, expected) => {
		expect(describeCall(call(overrides), false)).toBe(expected);
	});

	it("tells a running call from a stopped one", () => {
		const open = call({ result: null });
		expect(describeCall(open, true)).toBe('Searching documents for "pets lease"…');
		expect(describeCall(open, false)).toBe('Searching documents for "pets lease" stopped');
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
