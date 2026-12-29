export type ProviderId = string & { readonly __brand: "ProviderId" };
export type ConversationId = string & { readonly __brand: "ConversationId" };
export type MessageId = string & { readonly __brand: "MessageId" };

export function asProviderId(value: string): ProviderId {
	return value as ProviderId;
}

export function asConversationId(value: string): ConversationId {
	return value as ConversationId;
}

export function asMessageId(value: string): MessageId {
	return value as MessageId;
}

export type ProviderKind = "openai-compatible" | "anthropic-compatible";

export interface Provider {
	id: ProviderId;
	name: string;
	kind: ProviderKind;
	baseUrl: string;
	enabled: boolean;
	hasKey: boolean;
	/** Whether its models may search the documents. Has its own endpoint, so it is not in ProviderInput. */
	readsDocuments: boolean;
	createdAt: string;
	updatedAt: string;
}

// Client view of a provider. The API key never appears here.
export type ProviderSummary = Omit<Provider, "createdAt" | "updatedAt">;

// Input to create or update a provider. apiKey is write only.
// Send an empty string to keep the stored key on update.
export interface ProviderInput {
	name: string;
	kind: ProviderKind;
	baseUrl: string;
	enabled: boolean;
	apiKey: string;
}

export type ProviderTestResult =
	| { ok: true; models: string[] }
	| { ok: false; message: string };

export interface ModelRef {
	providerId: ProviderId;
	modelId: string;
}

export interface ModelInfo {
	id: string;
	/** Context window in tokens. Null when the provider does not report it. */
	contextLength: number | null;
}

export type Role = "user" | "assistant" | "system";

export type MessageStatus = "complete" | "streaming" | "aborted" | "error";

/**
 * What a finished reply cost. Null fields are figures the provider did not report. A reply with
 * tool calls takes several requests. The first two figures describe the last one.
 */
export interface ReplyStats {
	/** Prompt and reply, thinking included. This is what the chat fills in the KV cache. */
	contextTokens: number | null;
	tokensPerSecond: number | null;
	/** From the first request to the last token, tools included. */
	durationMs: number;
}

export interface ToolRequest {
	id: string;
	name: string;
	/** JSON, as the model wrote it. */
	arguments: string;
}

/** A page that a tool found or opened. The address is http or https, checked on the server. */
export interface Source {
	title: string;
	url: string;
}

export interface ToolResult {
	ok: boolean;
	text: string;
	/** Only for web tools. */
	sources?: Source[];
}

export interface ToolCall extends ToolRequest {
	/** Offset in the message content where the call happened. */
	at: number;
	/** Null while it runs, and for good when the reply stopped first. */
	result: ToolResult | null;
}

export interface Message {
	id: MessageId;
	conversationId: ConversationId;
	role: Role;
	content: string;
	model: ModelRef | null;
	status: MessageStatus;
	createdAt: string;
	/** Null for user messages, unfinished replies, and replies stored before stats existed. */
	stats: ReplyStats | null;
	/** In the order they happened. Empty for user messages. */
	toolCalls: ToolCall[];
}

/** A file whose text the models may search. */
export interface DocumentInfo {
	name: string;
	/** Of the uploaded file, in bytes. */
	size: number;
	parts: number;
	createdAt: string;
}

export interface Conversation {
	id: ConversationId;
	title: string;
	model: ModelRef;
	systemPrompt: string;
	createdAt: string;
	updatedAt: string;
}

export type StreamEvent =
	| { type: "token"; text: string }
	| { type: "tool_call"; call: ToolCall }
	| { type: "tool_result"; id: string; result: ToolResult }
	| { type: "done"; stats: ReplyStats }
	| { type: "error"; message: string };

export type RunState =
	| { phase: "idle" }
	| { phase: "streaming"; messageId: MessageId }
	| { phase: "done" }
	| { phase: "aborted" }
	| { phase: "error"; message: string };
