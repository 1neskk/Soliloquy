import { describe, expect, it } from "vitest";
import { toText } from "../../src/lib/server/web/text";

const text = (html: string) => toText(html).text;

describe("toText", () => {
	it("keeps paragraphs apart and drops the whitespace of the source", () => {
		expect(text("<h1>Cats</h1>\n  <p>One\n\t cat &amp; one <b>dog</b>.</p><p>Two<br>lines</p>")).toBe(
			"Cats\n\nOne cat & one dog.\n\nTwo\nlines"
		);
	});

	it("puts a list item on its own line and a table row on one line", () => {
		const list = "<ul><li>One</li><li>Two <a href='https://example.com/secret'>link</a></li></ul>";
		const table = `<table><tr><th>Version</th><th>Date</th></tr>
			<tr><td><p>22</p></td><td><div>April</div><div>2024</div></td></tr></table>`;
		expect(text(list + table)).toBe("- One\n- Two link\n\nVersion | Date\n22 | April 2024");
	});

	it("keeps the whitespace of preformatted text", () => {
		expect(text("<p>Run:</p><pre>if a:\n    <b>b</b>\n\n\n  c</pre><p>Done</p>")).toBe(
			"Run:\n\nif a:\n    b\n\n\n  c\n\nDone"
		);
	});

	it.each([
		"<nav>Menu</nav>",
		"<header>Menu</header>",
		"<footer>Menu</footer>",
		"<aside>Menu</aside>",
		"<button>Menu</button>",
		"<select><option>Menu</select>",
		"<script>Menu</script>",
		"<style>Menu</style>",
		"<noscript>Menu</noscript>",
		"<template><p>Menu</p></template>",
		"<svg><text>Menu</text></svg>",
		"<div hidden><p>Menu</p><div>Menu</div></div>",
		"<input hidden>"
	])("leaves out %s and nothing after it", (html) => {
		expect(text(`<p>One</p>${html}<p>Two</p>`)).toBe("One\n\nTwo");
	});

	it("reads a page that is one big form", () => {
		expect(text("<form><p>One</p><input value='x'></form>")).toBe("One");
	});

	it("prefers the main part, unless it is too short to be the page", () => {
		const long = "A cat. ".repeat(40).trim();
		expect(text(`<div>Around</div><main><p>${long}</p></main><div>Around</div>`)).toBe(long);
		expect(text(`<article>${long}</article>Around<article>More</article>`)).toBe(`${long}\n\nMore`);
		expect(text("<div>Around</div><main>Loading</main>")).toBe("Around\n\nLoading");
	});

	it("takes the first title only, and never one of a drawing", () => {
		const page = "<svg><title>Icon</title></svg><title>\n The  page </title><title>Other</title>";
		expect(toText(`${page}<p>One</p>`)).toEqual({ title: "The page", text: "One" });
		expect(toText("<p>One</p>").title).toBe("");
		expect(toText(`<title>${"long ".repeat(1000)}</title>`).title).toHaveLength(200);
	});

	it("keeps what comes before a part that is nested too deep", () => {
		expect(text(`<p>One</p>${"<div>".repeat(300)}Two`)).toBe("One");
		expect(text(`<p>One</p>${"<div>".repeat(200)}Two`)).toBe("One\n\nTwo");
	});
});
