import { describe, expect, it } from "vitest";
import { linger } from "../src/lib/linger";

/** An element whose running transitions end after these many milliseconds. */
function moving(...ends: number[]): Element {
	const animations = ends.map((endTime) => ({ effect: { getComputedTiming: () => ({ endTime }) } }));
	return { getAnimations: () => animations } as unknown as Element;
}

describe("linger", () => {
	it("keeps the element until its longest transition ends", () => {
		expect(linger(moving(160, 280, 180))().duration).toBe(280);
	});

	it("lets the element go at once when nothing moves, as with reduced motion", () => {
		expect(linger(moving())().duration).toBe(0);
	});

	it("measures each exit again, because an interrupted one is shorter", () => {
		const ends = [280];
		const exit = linger({ getAnimations: () => moving(...ends).getAnimations() } as unknown as Element);
		expect(exit().duration).toBe(280);
		ends[0] = 90;
		expect(exit().duration).toBe(90);
	});
});
