import { describe, expect, it } from "vitest";
import { describeStats } from "../../src/lib/chat/stats";
import type { ReplyStats } from "../../src/lib/domain/types";

const stats: ReplyStats = { contextTokens: 3980, tokensPerSecond: 184.27, durationMs: 21_480 };

function duration(durationMs: number): string {
	return describeStats({ contextTokens: null, tokensPerSecond: null, durationMs });
}

describe("describeStats", () => {
	it("shows the KV cache against its limit, the speed, and the time", () => {
		expect(describeStats(stats, { limit: 262_144 })).toBe("KV cache 3.98K / 262K · 184 t/s · 21.5 s");
	});

	it("shows the KV cache alone when the limit is unknown", () => {
		expect(describeStats(stats, { limit: null })).toBe("KV cache 3.98K · 184 t/s · 21.5 s");
	});

	it("leaves out the KV cache without a context or a reading", () => {
		expect(describeStats(stats)).toBe("184 t/s · 21.5 s");
		expect(describeStats({ ...stats, contextTokens: null }, { limit: 262_144 })).toBe(
			"184 t/s · 21.5 s"
		);
	});

	it("leaves out an unknown speed", () => {
		expect(describeStats({ ...stats, tokensPerSecond: null }, { limit: 1_000_000 })).toBe(
			"KV cache 3.98K / 1M · 21.5 s"
		);
	});

	it("keeps three significant digits of a slow speed", () => {
		expect(describeStats({ ...stats, tokensPerSecond: 7.4567 })).toBe("7.46 t/s · 21.5 s");
	});

	it("switches to minutes without a rounding gap", () => {
		expect(duration(59_940)).toBe("59.9 s");
		expect(duration(59_960)).toBe("1 min 0 s");
		expect(duration(83_400)).toBe("1 min 23 s");
		expect(duration(119_700)).toBe("2 min 0 s");
	});
});
