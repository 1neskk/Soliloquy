import type { ModelRef } from "../domain/types";
import type { ModelGroup } from "./types";

/** The context window in tokens. Null when the provider does not report it or does not list the model. */
export function contextLengthOf(groups: ModelGroup[], model: ModelRef | null): number | null {
	const group = groups.find((entry) => entry.providerId === model?.providerId);
	return group?.models.find((entry) => entry.id === model?.modelId)?.contextLength ?? null;
}
