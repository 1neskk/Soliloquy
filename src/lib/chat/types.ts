import type { ProviderId } from "../domain/types";

export interface ModelGroup {
	providerId: ProviderId;
	name: string;
	models: string[];
}
