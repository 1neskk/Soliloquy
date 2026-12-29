import type { ReplyStats } from "../domain/types";

const tokenFormat = new Intl.NumberFormat("en", {
	notation: "compact",
	maximumSignificantDigits: 3
});
const speedFormat = new Intl.NumberFormat("en", { maximumSignificantDigits: 3 });

function describeDuration(ms: number): string {
	// Round before the choice of unit, so 59.96 s does not become "60.0 s".
	const tenths = Math.round(ms / 100);
	if (tenths < 600) return `${(tenths / 10).toFixed(1)} s`;
	const seconds = Math.round(ms / 1000);
	return `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}

/** One line for a finished reply. Pass `context` to include how full the KV cache is. */
export function describeStats(stats: ReplyStats, context?: { limit: number | null }): string {
	const parts: string[] = [];
	if (context && stats.contextTokens !== null) {
		const total = context.limit === null ? "" : ` / ${tokenFormat.format(context.limit)}`;
		parts.push(`KV cache ${tokenFormat.format(stats.contextTokens)}${total}`);
	}
	if (stats.tokensPerSecond !== null) {
		parts.push(`${speedFormat.format(stats.tokensPerSecond)} t/s`);
	}
	parts.push(describeDuration(stats.durationMs));
	return parts.join(" · ");
}
