import type { ReplyStats } from "../../domain/types";

/** A reply that arrives in one burst says nothing about the speed of the model. */
const MIN_SPEED_WINDOW_MS = 100;

/** Times one reply. Start it right before the provider request. */
export function startMeter() {
	const startedAt = performance.now();
	let firstOutputAt: number | null = null;

	return {
		/** Call on every piece of output, thinking included. Only the first call counts. */
		output(): void {
			firstOutputAt ??= performance.now();
		},

		/** `outputTokens` covers what came after the first output, so hidden reasoning stays out. */
		read(tokens: { contextTokens: number | null; outputTokens: number | null }): ReplyStats {
			const now = performance.now();
			const windowMs = firstOutputAt === null ? 0 : now - firstOutputAt;
			const outputTokens = tokens.outputTokens ?? 0;
			return {
				contextTokens: tokens.contextTokens,
				tokensPerSecond:
					outputTokens > 0 && windowMs >= MIN_SPEED_WINDOW_MS
						? outputTokens / (windowMs / 1000)
						: null,
				durationMs: now - startedAt
			};
		}
	};
}
