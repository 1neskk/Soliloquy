// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { highlightCodeBlocks } from "../../src/lib/chat/highlight";
import { renderMarkdown } from "../../src/lib/chat/markdown";

async function highlight(lang: string, source: string): Promise<HTMLElement> {
	const root = document.createElement("div");
	root.innerHTML = renderMarkdown(`\`\`\`${lang}\n${source}\n\`\`\``);
	await highlightCodeBlocks(root);
	return root.querySelector<HTMLElement>("pre code")!;
}

function keywords(code: HTMLElement): (string | null)[] {
	return [...code.querySelectorAll(".hljs-keyword")].map((span) => span.textContent);
}

describe("highlightCodeBlocks", () => {
	it("marks up tokens and keeps the source text", async () => {
		const code = await highlight("python", "def f(x):\n    return x < 1");
		expect(keywords(code)).toEqual(["def", "return"]);
		expect(code.textContent).toBe("def f(x):\n    return x < 1");
	});

	it("uses the C++ and C# grammars, not C", async () => {
		expect(keywords(await highlight("c++", "class A { virtual void f(); };"))).toContain("virtual");
		expect(keywords(await highlight("c#", "public async Task Run();"))).toContain("async");
	});

	it("highlights a block that is still streaming and not valid yet", async () => {
		expect(keywords(await highlight("json", '{"a": true, <'))).toEqual(["true"]);
	});

	it("leaves an unknown language as plain text", async () => {
		const code = await highlight("brainrot", "<b>def</b>");
		expect(code.children).toHaveLength(0);
		expect(code.textContent).toBe("<b>def</b>");
	});
});
