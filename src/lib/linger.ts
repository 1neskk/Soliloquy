import type { TransitionConfig } from "svelte/transition";

/**
 * Keeps a removed element on the page until its CSS transitions end.
 * Svelte marks a leaving element `inert`, so the CSS describes the exit under `[inert]`.
 */
export function linger(node: Element): () => TransitionConfig {
	// Svelte calls this again for each exit, so an interrupted one gets its own duration.
	return () => ({
		duration: Math.max(
			0,
			...node.getAnimations().map((animation) => Number(animation.effect?.getComputedTiming().endTime))
		)
	});
}
