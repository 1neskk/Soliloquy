// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { renderMarkdown } from "../../src/lib/chat/markdown";

describe("renderMarkdown", () => {
	it("renders a code fence as a .codeblock with language label and escaped content", () => {
		const html = renderMarkdown("```python\ndef f(x):\n    return x < 1\n```");
		expect(html).toContain('class="codeblock"');
		expect(html).toContain('<span class="lang">python</span>');
		expect(html).toContain('class="language-python"');
		expect(html).toContain("def f(x):");
		expect(html).toContain("return x &lt; 1");
		expect(html).not.toContain("return x < 1");
		expect(html).toContain('data-code="');
		expect(html).toContain('aria-label="Copy code"');
	});

	it("renders inline code as a plain code element", () => {
		const html = renderMarkdown("Use `n = 1` here.");
		expect(html).toContain("<code>n = 1</code>");
		expect(html).not.toContain("codeblock");
	});

	it("renders tables and lists", () => {
		const html = renderMarkdown("| a | b |\n| - | - |\n| 1 | 2 |\n\n- one\n- two");
		expect(html).toContain("<table>");
		expect(html).toContain("<li>one</li>");
	});

	it("strips injected script tags and event handler attributes", () => {
		const html = renderMarkdown(
			'<script>alert("x")</script>\n\n<img src="x" onerror="alert(1)">\n\n[click](javascript:alert(1))'
		);
		expect(html).not.toContain("<script>");
		expect(html).not.toContain("onerror");
		expect(html).not.toContain("javascript:");
	});

	it("keeps safe links and headings", () => {
		const html = renderMarkdown("# Title\n\n[docs](https://example.com)");
		expect(html).toContain("<h1>Title</h1>");
		expect(html).toContain('href="https://example.com"');
	});

	const links = (source: string) => {
		const root = document.createElement("div");
		root.innerHTML = renderMarkdown(source);
		return [...root.querySelectorAll("a, area")].map((link) => [
			link.getAttribute("target"),
			link.getAttribute("rel")
		]);
	};

	it.each([
		"[docs](https://example.com/a)",
		"<http://example.com>",
		"See https://example.com.",
		"[docs](//example.com/a)",
		'<a href="HTTPS://example.com" target="_self" rel="opener">docs</a>',
		'<a href="/\\example.com">docs</a>',
		'<svg><a href="https://example.com"><text>docs</text></a></svg>',
		'<svg><a xlink:href="https://example.com"><text>docs</text></a></svg>',
		'<map><area href="https://example.com"></map>'
	])("opens %s in a new tab, without telling the site about this app", (source) => {
		expect(links(source)).toEqual([["_blank", "noopener noreferrer"]]);
	});

	it.each(["[a](/settings)", "[a](#part)", "[a](file.txt)", "[a](mailto:me@example.com)"])(
		"leaves %s as it is",
		(source) => {
			expect(links(source)).toEqual([[null, null]]);
		}
	);
});
