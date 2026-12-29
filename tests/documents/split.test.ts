import { describe, expect, it } from "vitest";
import { splitText } from "../../src/lib/server/documents/split";

const sentence = "The tenant may keep one cat in the flat. ";
const paragraph = sentence.repeat(10).trim();

describe("splitText", () => {
	it.each([
		["paragraphs", Array(40).fill(paragraph).join("\n\n")],
		["Windows line ends", Array(40).fill(paragraph).join("\r\n\r\n")],
		["one long paragraph", sentence.repeat(200)],
		["no whitespace at all", "x".repeat(5000)],
		["characters of two code units", `a${"😀".repeat(3000)}`],
		["a long word after a short one", `short ${"x".repeat(3000)} end`],
		["leading and trailing blank lines", `\n\n\n${sentence.repeat(100)}\n\n\n`],
		["a long gap", `start${" ".repeat(3000)}end`]
	])("loses nothing and keeps every part short: %s", (_name, text) => {
		const parts = splitText(text);
		expect(parts.join("")).toBe(text);
		expect(parts.length).toBeGreaterThan(1);
		for (const part of parts) {
			expect(part.length).toBeGreaterThan(0);
			expect(part.length).toBeLessThanOrEqual(1200);
			expect(part.isWellFormed()).toBe(true);
		}
	});

	it("keeps a short text whole", () => {
		expect(splitText("One.\n\nTwo.")).toEqual(["One.\n\nTwo."]);
	});

	it("ends a part after a paragraph", () => {
		const pair = `${paragraph}\n\n${paragraph}`;
		expect(splitText(`${pair}\n\n${pair}`)).toEqual([`${pair}\n\n`, pair]);
	});

	it("cuts a long paragraph between words", () => {
		for (const part of splitText(sentence.repeat(200).trim()).slice(0, -1)) {
			expect(part).toMatch(/^\w.* $/);
		}
	});

	it("keeps a heading together with the start of the long paragraph below it", () => {
		const [first] = splitText(`Pets\n\n${sentence.repeat(60)}`);
		expect(first).toMatch(/^Pets\n\nThe tenant/);
	});
});
