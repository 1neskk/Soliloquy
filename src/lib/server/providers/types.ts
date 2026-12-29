import type {
	ModelInfo,
	ProviderId,
	ProviderKind,
	ReplyStats,
	ToolRequest,
	ToolResult
} from "../../domain/types";

export interface ToolDefinition {
	name: string;
	description: string;
	/** JSON Schema of the arguments. */
	inputSchema: Record<string, unknown>;
}

/** A call and its result are one object, so an adapter cannot send a call without a result. */
export type AnsweredCall = ToolRequest & { result: ToolResult };

export type ChatMessage =
	| { role: "user"; content: string }
	| {
			role: "assistant";
			content: string;
			calls?: AnsweredCall[];
			/** From `tool_calls` of the same adapter in the same run. Never stored. */
			echo?: unknown;
	  };

export type ProviderEvent =
	| { type: "token"; text: string }
	/**
	 * At most once per request, right before `done`. `echo` is the adapter's own copy of what the
	 * server needs back with the results, such as signed thinking.
	 */
	| { type: "tool_calls"; calls: ToolRequest[]; echo: unknown }
	| { type: "done"; stats: ReplyStats }
	/** `rejected` means the server refused the request itself, before any output. */
	| { type: "error"; message: string; rejected?: true };

export interface ChatRequest {
	modelId: string;
	messages: ChatMessage[];
	systemPrompt?: string;
	tools?: ToolDefinition[];
	signal?: AbortSignal;
}

export interface ChatProvider {
	listModels(): Promise<ModelInfo[]>;
	streamChat(request: ChatRequest): AsyncIterable<ProviderEvent>;
}

export interface ProviderConfig {
	id: ProviderId;
	name: string;
	kind: ProviderKind;
	baseUrl: string;
	apiKey: string | null;
}
