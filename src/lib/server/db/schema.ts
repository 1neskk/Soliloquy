import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import type { ReplyStats, ToolCall } from "../../domain/types";

export const providers = sqliteTable("providers", {
	id: text("id").primaryKey(),
	name: text("name").notNull(),
	kind: text("kind").notNull(),
	baseUrl: text("base_url").notNull(),
	enabled: integer("enabled", { mode: "boolean" }).notNull(),
	encryptedKey: text("encrypted_key"),
	keyIv: text("key_iv"),
	readsDocuments: integer("reads_documents", { mode: "boolean" }).notNull().default(false),
	createdAt: text("created_at").notNull(),
	updatedAt: text("updated_at").notNull()
});

export const conversations = sqliteTable("conversations", {
	id: text("id").primaryKey(),
	title: text("title").notNull(),
	providerId: text("provider_id").notNull(),
	modelId: text("model_id").notNull(),
	systemPrompt: text("system_prompt").notNull(),
	createdAt: text("created_at").notNull(),
	updatedAt: text("updated_at").notNull()
});

export const messages = sqliteTable("messages", {
	id: text("id").notNull().unique(),
	conversationId: text("conversation_id").notNull().references(() => conversations.id),
	role: text("role").notNull(),
	content: text("content").notNull(),
	providerId: text("provider_id"),
	modelId: text("model_id"),
	status: text("status").notNull(),
	createdAt: text("created_at").notNull(),
	stats: text("stats", { mode: "json" }).$type<ReplyStats>(),
	toolCalls: text("tool_calls", { mode: "json" }).$type<ToolCall[]>(),
	seq: integer("seq").primaryKey({ autoIncrement: true })
});

export const documents = sqliteTable("documents", {
	name: text("name").primaryKey(),
	size: integer("size").notNull(),
	parts: integer("parts").notNull(),
	createdAt: text("created_at").notNull()
});

export const suggestions = sqliteTable("suggestions", {
	id: integer("id").primaryKey(),
	prompts: text("prompts", { mode: "json" }).$type<string[]>().notNull(),
	attemptedAt: text("attempted_at").notNull()
});

export const schema = { providers, conversations, messages, documents, suggestions };
