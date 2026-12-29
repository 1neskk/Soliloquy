import { expect, it } from "vitest";
import { describeDocument } from "../../src/lib/documents";

it.each([
	[1, 1, "1 KB · 1 part · Dec 28, 2026"],
	[999 * 1024, 700, "999 KB · 700 parts · Dec 28, 2026"],
	[999 * 1024 + 1, 1708, "1.0 MB · 1,708 parts · Dec 28, 2026"],
	[20 * 1024 * 1024, 17476, "20.0 MB · 17,476 parts · Dec 28, 2026"]
])("describes a document of %i bytes", (size, parts, expected) => {
	const createdAt = new Date(2026, 11, 28, 12).toISOString();
	expect(describeDocument({ name: "a", size, parts, createdAt })).toBe(expected);
});
