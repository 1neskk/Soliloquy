import type { ProviderId, ModelRef } from "../domain/types";

export interface ModelGroup {
	providerId: ProviderId;
	name: string;
	models: string[];
}

export type ModelOption = ModelRef;
