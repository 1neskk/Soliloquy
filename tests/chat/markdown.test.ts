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

	function render(source: string): HTMLElement {
		const root = document.createElement("div");
		root.innerHTML = renderMarkdown(source);
		return root;
	}

	it.each([
		'<script>alert("x")</script>',
		'<img src="x" onerror="alert(1)">',
		'<a href="https://evil.test/?d=secret" style="position:fixed;inset:0;opacity:0">x</a>',
		"<style>a { position: fixed; inset: 0; opacity: 0 }</style>",
		'<form action="/api/conversations/1/messages" method="post"><button name="a">b</button></form>',
		'<svg><a xlink:href="https://evil.test"><text>x</text></a></svg>',
		'<map><area href="https://evil.test"></map>',
		'<b style="position:fixed">x',
		'<b\nonclick="alert(1)">x'
	])("shows %s as text", (source) => {
		for (const root of [render(source), render(`Text ${source} text`)]) {
			expect(root.textContent).toContain(source);
			expect(root.querySelector("script, img, a, area, style, form, button, svg, [style]")).toBeNull();
		}
	});

	it("does not turn a script address into a link", () => {
		expect(renderMarkdown("[click](javascript:alert(1))")).not.toContain("javascript:");
	});

	it("keeps plain tags without attributes", () => {
		expect(renderMarkdown("H<sub>2</sub>O<br>x<br />y")).toContain("H<sub>2</sub>O<br>x<br>y");
		const root = render("<details>\n<summary>More</summary>\n\n**bold**\n\n</details>");
		expect(root.querySelector("details > summary")!.textContent).toBe("More");
		expect(root.querySelector("details strong")!.textContent).toBe("bold");
	});

	it("keeps headings", () => {
		expect(renderMarkdown("# Title")).toContain("<h1>Title</h1>");
	});

	const links = (source: string) =>
		[...render(source).querySelectorAll("a")].map((link) =>
			["href", "title", "target", "rel"].map((name) => link.getAttribute(name))
		);

	it.each([
		["[docs](https://example.com/a?b=1&c=2)", "https://example.com/a?b=1&c=2"],
		['[docs](https://example.com/a "https://bank.test")', "https://example.com/a"],
		["<http://example.com>", "http://example.com/"],
		["See https://example.com.", "https://example.com/"],
		["[docs](//example.com/a)", "http://example.com/a"]
	])("sends %s through the app, in a new tab, and shows where it leads", (source, url) => {
		const href = `/out?to=${encodeURIComponent(url)}`;
		expect(links(source)).toEqual([[href, url, "_blank", "noopener noreferrer"]]);
	});

	it.each(["[a](/settings)", "[a](#part)", "[a](file.txt)", "[a](mailto:me@example.com)"])(
		"leaves %s as it is",
		(source) => {
			const [link] = links(source);
			expect(link).toEqual([/\((.*)\)/.exec(source)![1], null, null, null]);
		}
	);
});
