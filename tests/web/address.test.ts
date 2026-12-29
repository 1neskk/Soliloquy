import { describe, expect, it } from "vitest";
import { isKnown } from "../../src/lib/server/web/address";

const found = (url: string, address: string) =>
	isKnown(new URL(address), [{ title: "", url }], ["no address here"]);
const written = (text: string, address: string) => isKnown(new URL(address), [], ["Hello.", text]);

describe("isKnown", () => {
	it("takes an address from a source as it is, whatever its fragment", () => {
		expect(found("https://a.test/b?c=d", "https://a.test/b?c=d")).toBe(true);
		expect(found("https://a.test/b?c=d#e", "https://a.test/b?c=d#f")).toBe(true);
		for (const other of [
			"https://a.test/b",
			"https://a.test/b?c=d&e=f",
			"https://a.test/b/?c=d",
			"http://a.test/b?c=d",
			"https://me@a.test/b?c=d",
			"https://x.a.test/b?c=d"
		]) {
			expect(found("https://a.test/b?c=d", other), other).toBe(false);
		}
	});

	it.each([
		["https://a.test/b", "https://a.test/b"],
		["Read http://a.test/b please", "https://a.test/b"],
		["Read a.test/b/, please", "https://a.test/b"],
		["Is A.test down?", "https://a.test/"],
		["See (a.test/b).", "https://a.test/b"],
		["See [the page](https://a.test/b), then", "https://a.test/b"],
		["<https://a.test/b>", "https://a.test/b"],
		["**https://a.test/b**", "https://a.test/b"],
		["(https://a.test/Rust_(film)).", "https://a.test/Rust_(film)"],
		["https://a.test/b?c=d&e=f#g", "https://a.test/b?c=d&e=f"],
		["One\nhttps://a.test/caf\u00e9\nTwo", "https://a.test/caf%C3%A9"],
		["http://localhost/a", "http://localhost/a"],
		["https://web.test/save/https://a.test/b", "https://web.test/save/https://a.test/b"]
	])("finds the address in %j", (text, address) => {
		expect(written(text, address)).toBe(true);
	});

	it.each([
		["https://a.test/bc", "https://a.test/b"],
		["https://a.test/b", "https://a.test/bc"],
		["https://a.test/b", "https://a.test/b?secret"],
		["https://a.test/b", "https://a.test/B"],
		["https://a.test/b.html", "https://a.test/b"],
		["https://a.test/b", "https://b.a.test/b"],
		["nota.test/b", "https://a.test/b"],
		["me@a.test", "https://me.a.test/"],
		["What is a test?", "https://test/"]
	])("does not take %j for %s", (text, address) => {
		expect(written(text, address)).toBe(false);
	});
});
