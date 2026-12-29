// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { outHref } from "../../src/lib/chat/out";
import { GET } from "../../src/routes/out/+server";

const open = (href: string) =>
	GET({ url: new URL(href, "http://localhost") } as Parameters<typeof GET>[0]) as Response;

describe("/out", () => {
	it.each([
		"https://example.com/a?b=1&c=%22#d",
		"http://example.com/?q=<script>\"'&amp;",
		'https://example.com/#"><script>alert(1)</script>'
	])("leads to %s and nowhere else", async (url) => {
		const response = open(outHref(url));
		expect(response.status).toBe(200);
		expect(response.headers.get("location")).toBeNull();
		expect(response.headers.get("referrer-policy")).toBe("no-referrer");

		const page = new DOMParser().parseFromString(await response.text(), "text/html");
		const { href } = new URL(url);
		expect(page.querySelector("meta[http-equiv=refresh]")!.getAttribute("content")).toBe(`0;url=${href}`);
		expect(page.querySelector("a")!.getAttribute("href")).toBe(href);
		expect(page.querySelector("script")).toBeNull();
	});

	it.each(["/out", "/out?to=", "/out?to=/settings", "/out?to=javascript:alert(1)", "/out?to=data:text/html,x"])(
		"refuses %s",
		(href) => {
			expect(() => open(href)).toThrow(expect.objectContaining({ status: 400 }));
		}
	);
});
