import type { ModelInfo, ProviderId, ProviderKind, StreamEvent } from "../../domain/types";

export interface ChatMessage {
	role: "user" | "assistant" | "system";
	content: string;
}

export interface ChatRequest {
	modelId: string;
	messages: ChatMessage[];
	systemPrompt?: string;
	signal?: AbortSignal;
}

export interface ChatProvider {
	listModels(): Promise<ModelInfo[]>;
	streamChat(request: ChatRequest): AsyncIterable<StreamEvent>;
}

export interface ProviderConfig {
	id: ProviderId;
	name: string;
	kind: ProviderKind;
	baseUrl: string;
	apiKey: string | null;
}
