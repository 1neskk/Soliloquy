import type { ModelRef } from "../domain/types";
import type { ModelGroup } from "./types";

/**
 * Keep the models that contain every word of the query, in any order. The provider name counts as
 * part of each model, so "openai mini" works. Providers with nothing left are dropped.
 */
export function filterModels(groups: ModelGroup[], query: string): ModelGroup[] {
	const words = query.toLowerCase().split(/\s+/).filter(Boolean);
	return groups
		.map((group) => ({
			...group,
			models: group.models.filter((model) => {
				const text = `${group.name} ${model.id}`.toLowerCase();
				return words.every((word) => text.includes(word));
			})
		}))
		.filter((group) => group.models.length > 0);
}

/** The context window in tokens. Null when the provider does not report it or does not list the model. */
export function contextLengthOf(groups: ModelGroup[], model: ModelRef | null): number | null {
	const group = groups.find((entry) => entry.providerId === model?.providerId);
	return group?.models.find((entry) => entry.id === model?.modelId)?.contextLength ?? null;
}
