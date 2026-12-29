// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { renderMarkdown } from "../../src/lib/chat/markdown";

describe("math rendering", () => {
	it("renders inline math with KaTeX", () => {
		const html = renderMarkdown("Energy is $E = mc^2$ at rest.");
		expect(html).toContain("katex");
		expect(html).not.toContain("$E = mc^2$");
	});

	it("renders display math in display mode", () => {
		const html = renderMarkdown("$$\\int_0^1 x^2\\,dx$$");
		expect(html).toContain("katex-display");
		expect(html).toContain("katex");
	});

	it("renders display math inside a paragraph", () => {
		const html = renderMarkdown("The result is $$\\frac{1}{2}$$ done.");
		expect(html).toContain("katex");
	});

	it("keeps an escaped dollar as a literal dollar sign", () => {
		const html = renderMarkdown("It costs \\$5 and \\$10.");
		expect(html).toContain("$5");
		expect(html).not.toContain("katex");
	});

	it("leaves a lone dollar with no closing delimiter as text", () => {
		const html = renderMarkdown("Prices start at $5 today.");
		expect(html).toContain("$5");
		expect(html).not.toContain("katex");
	});

	it("falls back to raw source for invalid TeX without throwing", () => {
		expect(() => renderMarkdown("Bad: $\\badcmd$ here.")).not.toThrow();
		const html = renderMarkdown("Bad: $\\badcmd$ here.");
		expect(html).toContain("math-raw");
		expect(html).toContain("\\badcmd");
	});

	it("falls back to raw source for invalid display TeX without throwing", () => {
		const html = renderMarkdown("$$\\badcmd$$");
		expect(html).toContain("math-raw");
		expect(html).toContain("\\badcmd");
	});
});
