import { randomUUID } from "node:crypto";
import { asc, desc, eq, lt, sql } from "drizzle-orm";
import type {
	Conversation,
	ConversationId,
	Message,
	MessageId,
	MessageStatus,
	ModelRef,
	Provider,
	ProviderId,
	ProviderInput,
	ProviderKind,
	ProviderSummary,
	ReplyStats,
	Role,
	ToolCall
} from "../../domain/types";
import {
	asConversationId,
	asMessageId,
	asProviderId
} from "../../domain/types";
import { decryptKey, encryptKey } from "../crypto";
import type { AppDatabase } from "./client";
import { createDocumentRepository } from "./documents";
import { conversations, messages, providers, suggestions } from "./schema";

type ProviderRow = typeof providers.$inferSelect;
type ConversationRow = typeof conversations.$inferSelect;
type MessageRow = typeof messages.$inferSelect;

export interface CreateConversationInput {
	title: string;
	model: ModelRef;
	systemPrompt: string;
}

export interface RuntimeProvider {
	id: ProviderId;
	name: string;
	kind: ProviderKind;
	baseUrl: string;
	apiKey: string | null;
}

export interface AppendMessageInput {
	role: Role;
	content: string;
	model: ModelRef | null;
	status: MessageStatus;
}

function nowIso(): string {
	return new Date().toISOString();
}

function toProvider(row: ProviderRow): Provider {
	return {
		id: asProviderId(row.id),
		name: row.name,
		kind: row.kind as Provider["kind"],
		baseUrl: row.baseUrl,
		enabled: row.enabled,
		hasKey: row.encryptedKey !== null,
		readsDocuments: row.readsDocuments,
		createdAt: row.createdAt,
		updatedAt: row.updatedAt
	};
}

function toProviderSummary(row: ProviderRow): ProviderSummary {
	const { id, name, kind, baseUrl, enabled, hasKey, readsDocuments } = toProvider(row);
	return { id, name, kind, baseUrl, enabled, hasKey, readsDocuments };
}

function toRuntime(row: ProviderRow): RuntimeProvider {
	let apiKey: string | null = null;
	if (row.encryptedKey !== null || row.keyIv !== null) {
		if (row.encryptedKey === null || row.keyIv === null) {
			throw new Error(`Provider ${row.id} has an incomplete encrypted key`);
		}
		apiKey = decryptKey({
			ciphertext: row.encryptedKey,
			iv: row.keyIv
		});
	}
	return {
		id: asProviderId(row.id),
		name: row.name,
		kind: row.kind as ProviderKind,
		baseUrl: row.baseUrl,
		apiKey
	};
}

function toConversation(row: ConversationRow): Conversation {
	return {
		id: asConversationId(row.id),
		title: row.title,
		model: {
			providerId: asProviderId(row.providerId),
			modelId: row.modelId
		},
		systemPrompt: row.systemPrompt,
		createdAt: row.createdAt,
		updatedAt: row.updatedAt
	};
}

function toMessage(row: MessageRow): Message {
	return {
		id: asMessageId(row.id),
		conversationId: asConversationId(row.conversationId),
		role: row.role as Role,
		content: row.content,
		model:
			row.providerId !== null && row.modelId !== null
				? { providerId: asProviderId(row.providerId), modelId: row.modelId }
				: null,
		status: row.status as MessageStatus,
		createdAt: row.createdAt,
		stats: row.stats,
		toolCalls: row.toolCalls ?? []
	};
}

export function createRepositories(db: AppDatabase) {
	return {
		providers: {
			create(input: ProviderInput): Provider {
				const encrypted = input.apiKey === "" ? null : encryptKey(input.apiKey);
				const now = nowIso();
				const row: ProviderRow = {
					id: randomUUID(),
					name: input.name,
					kind: input.kind,
					baseUrl: input.baseUrl,
					enabled: input.enabled,
					encryptedKey: encrypted?.ciphertext ?? null,
					keyIv: encrypted?.iv ?? null,
					readsDocuments: false,
					createdAt: now,
					updatedAt: now
				};
				db.insert(providers).values(row).run();
				return toProvider(row);
			},

			list(): ProviderSummary[] {
				return db
					.select()
					.from(providers)
					.orderBy(asc(providers.createdAt), sql`rowid ASC`)
					.all()
					.map(toProviderSummary);
			},

			get(id: ProviderId): ProviderSummary | null {
				const row = db
					.select()
					.from(providers)
					.where(eq(providers.id, id))
					.get();
				return row ? toProviderSummary(row) : null;
			},

			getRuntime(id: ProviderId): RuntimeProvider | null {
				const row = db
					.select()
					.from(providers)
					.where(eq(providers.id, id))
					.get();
				return row ? toRuntime(row) : null;
			},

			listRuntime(): RuntimeProvider[] {
				return db
					.select()
					.from(providers)
					.where(eq(providers.enabled, true))
					.orderBy(asc(providers.createdAt), sql`rowid ASC`)
					.all()
					.map(toRuntime);
			},

			update(id: ProviderId, input: ProviderInput): ProviderSummary | null {
				const existing = db
					.select()
					.from(providers)
					.where(eq(providers.id, id))
					.get();
				if (!existing) {
					return null;
				}
				let encryptedKey = existing.encryptedKey;
				let keyIv = existing.keyIv;
				if (input.apiKey !== "") {
					const encrypted = encryptKey(input.apiKey);
					encryptedKey = encrypted.ciphertext;
					keyIv = encrypted.iv;
				}
				const updated = db
					.update(providers)
					.set({
						name: input.name,
						kind: input.kind,
						baseUrl: input.baseUrl,
						enabled: input.enabled,
						encryptedKey,
						keyIv,
						updatedAt: nowIso()
					})
					.where(eq(providers.id, id))
					.returning()
					.get();
				return updated ? toProviderSummary(updated) : null;
			},

			/** The only way to change this. An edit with update() leaves it alone. */
			setReadsDocuments(id: ProviderId, readsDocuments: boolean): ProviderSummary | null {
				const updated = db
					.update(providers)
					.set({ readsDocuments })
					.where(eq(providers.id, id))
					.returning()
					.get();
				return updated ? toProviderSummary(updated) : null;
			},

			delete(id: ProviderId): boolean {
				const result = db.delete(providers).where(eq(providers.id, id)).run();
				return result.changes > 0;
			}
		},

		conversations: {
			create(input: CreateConversationInput): Conversation {
				const now = nowIso();
				const row: ConversationRow = {
					id: randomUUID(),
					title: input.title,
					providerId: input.model.providerId,
					modelId: input.model.modelId,
					systemPrompt: input.systemPrompt,
					createdAt: now,
					updatedAt: now
				};
				db.insert(conversations).values(row).run();
				return toConversation(row);
			},

			get(id: ConversationId): Conversation | null {
				const row = db
					.select()
					.from(conversations)
					.where(eq(conversations.id, id))
					.get();
				return row ? toConversation(row) : null;
			},

			list(): Conversation[] {
				return db
					.select()
					.from(conversations)
					.orderBy(desc(conversations.updatedAt), sql`rowid DESC`)
					.all()
					.map(toConversation);
			},

			/** Leaves updatedAt alone, so a rename does not reorder list(). */
			rename(id: ConversationId, title: string): Conversation | null {
				const row = db
					.update(conversations)
					.set({ title })
					.where(eq(conversations.id, id))
					.returning()
					.get();
				return row ? toConversation(row) : null;
			},

			touch(id: ConversationId): void {
				const existing = db
					.select()
					.from(conversations)
					.where(eq(conversations.id, id))
					.get();
				if (!existing) {
					return;
				}
				// Strictly newer than every conversation, not just this one, so a
				// touch always moves the conversation to the front of list().
				const globalMax = db.$client
					.prepare("SELECT MAX(updated_at) AS max FROM conversations")
					.get() as { max: string | null };
				const next = Math.max(
					Date.now(),
					new Date(existing.updatedAt).getTime() + 1,
					globalMax.max ? new Date(globalMax.max).getTime() + 1 : 0
				);
				db.update(conversations)
					.set({ updatedAt: new Date(next).toISOString() })
					.where(eq(conversations.id, id))
					.run();
			},

			delete(id: ConversationId): boolean {
				return db.transaction((tx) => {
					tx.delete(messages).where(eq(messages.conversationId, id)).run();
					tx.delete(suggestions).run();
					const result = tx.delete(conversations).where(eq(conversations.id, id)).run();
					return result.changes > 0;
				});
			}
		},

		messages: {
			append(conversationId: ConversationId, input: AppendMessageInput): Message {
				const message: Message = {
					id: asMessageId(randomUUID()),
					conversationId,
					role: input.role,
					content: input.content,
					model: input.model,
					status: input.status,
					createdAt: nowIso(),
					stats: null,
					toolCalls: []
				};
				db.insert(messages)
					.values({
						id: message.id,
						conversationId: message.conversationId,
						role: message.role,
						content: message.content,
						providerId: message.model?.providerId ?? null,
						modelId: message.model?.modelId ?? null,
						status: message.status,
						createdAt: message.createdAt,
						stats: message.stats
					})
					.run();
				return message;
			},

			listByConversation(conversationId: ConversationId): Message[] {
				return db
					.select()
					.from(messages)
					.where(eq(messages.conversationId, conversationId))
					.orderBy(asc(messages.seq))
					.all()
					.map(toMessage);
			},

			update(
				id: MessageId,
				input: {
					content: string;
					status: MessageStatus;
					stats: ReplyStats | null;
					toolCalls: ToolCall[];
				}
			): void {
				db.update(messages)
					.set({
						content: input.content,
						status: input.status,
						stats: input.stats,
						toolCalls: input.toolCalls
					})
					.where(eq(messages.id, id))
					.run();
			}
		},

		documents: createDocumentRepository(db),

		suggestions: {
			list(): string[] {
				return db.select().from(suggestions).get()?.prompts ?? [];
			},

			/**
			 * Starts an attempt to replace the set, unless one has started since
			 * newestChatAt. Returns the claim that save() needs, or null when there is
			 * no attempt to make.
			 */
			claim(newestChatAt: string): string | null {
				const attemptedAt = nowIso();
				const row = db
					.insert(suggestions)
					.values({ id: 1, prompts: [], attemptedAt })
					.onConflictDoUpdate({
						target: suggestions.id,
						set: { attemptedAt },
						setWhere: lt(suggestions.attemptedAt, newestChatAt)
					})
					.returning()
					.get();
				return row?.attemptedAt ?? null;
			},

			/** Drops the prompts when a delete or a newer attempt has ended the claim. */
			save(claim: string, prompts: string[]): void {
				db.update(suggestions)
					.set({ prompts })
					.where(eq(suggestions.attemptedAt, claim))
					.run();
			}
		}
	};
}

export type Repositories = ReturnType<typeof createRepositories>;
