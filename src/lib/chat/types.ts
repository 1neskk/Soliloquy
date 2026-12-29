import type { ModelInfo, ProviderId } from "../domain/types";

export interface ModelGroup {
	providerId: ProviderId;
	name: string;
	models: ModelInfo[];
}

export const MAX_TITLE_LENGTH = 100;

/** `peek` follows the pointer. `open` is modal and stays until the user closes it. */
export type DrawerMode = "closed" | "peek" | "open";
