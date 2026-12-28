import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeDatabase, createDatabase, type AppDatabase } from "../../src/lib/server/db/client";
import { createRepositories, type Repositories } from "../../src/lib/server/db/repositories";
import { decryptKey } from "../../src/lib/server/crypto";
import { asProviderId, type ProviderInput } from "../../src/lib/domain/types";

let dir: string;
let db: AppDatabase;
let repos: Repositories;
let savedSecret: string | undefined;

function providerInput(overrides: Partial<ProviderInput> = {}): ProviderInput {
	return {
		name: "local",
		kind: "openai-compatible",
		baseUrl: "http://localhost:1234/v1",
		enabled: true,
		apiKey: "",
		...overrides
	};
}

function rawProviderRow(id: string) {
	return db.$client
		.prepare("SELECT encrypted_key, key_iv FROM providers WHERE id = ?")
		.get(id) as { encrypted_key: string | null; key_iv: string | null };
}

beforeEach(() => {
	savedSecret = process.env.PROVIDER_KEY_SECRET;
	process.env.PROVIDER_KEY_SECRET = Buffer.from(randomBytes(32)).toString("base64");
	dir = mkdtempSync(join(tmpdir(), "llm-chat-test-"));
	db = createDatabase(join(dir, "test.db"));
	repos = createRepositories(db);
});

afterEach(() => {
	closeDatabase(db);
	rmSync(dir, { recursive: true, force: true });
	if (savedSecret === undefined) {
		delete process.env.PROVIDER_KEY_SECRET;
	} else {
		process.env.PROVIDER_KEY_SECRET = savedSecret;
	}
});

describe("repositories", () => {
	it("creates a conversation and reads history back in append order", () => {
		const conversation = repos.conversations.create({
			title: "first",
			model: { providerId: asProviderId("provider-1"), modelId: "model-a" },
			systemPrompt: "be helpful"
		});
		const user = repos.messages.append(conversation.id, {
			role: "user",
			content: "hello",
			model: null,
			status: "complete"
		});
		repos.messages.append(conversation.id, {
			role: "assistant",
			content: "hi there",
			model: { providerId: asProviderId("provider-1"), modelId: "model-a" },
			status: "complete"
		});

		const history = repos.messages.listByConversation(conversation.id);
		expect(history.map((message) => message.content)).toEqual(["hello", "hi there"]);
		expect(history[0]?.id).toBe(user.id);
		expect(history[0]?.model).toBeNull();
		expect(history[1]?.model).toEqual({
			providerId: asProviderId("provider-1"),
			modelId: "model-a"
		});
		expect(history[0]).not.toHaveProperty("seq");
	});

	it("updates message content and status together and touches conversation updatedAt", () => {
		const conversation = repos.conversations.create({
			title: "status",
			model: { providerId: asProviderId("p"), modelId: "m" },
			systemPrompt: ""
		});
		const message = repos.messages.append(conversation.id, {
			role: "assistant",
			content: "partial",
			model: null,
			status: "streaming"
		});
		repos.messages.update(message.id, {
			content: "partial reply",
			status: "aborted",
			stats: null,
			toolCalls: []
		});
		const updated = repos.messages.listByConversation(conversation.id)[0];
		expect(updated?.content).toBe("partial reply");
		expect(updated?.status).toBe("aborted");

		const before = repos.conversations.get(conversation.id)?.updatedAt;
		repos.conversations.touch(conversation.id);
		expect(repos.conversations.get(conversation.id)?.updatedAt).not.toBe(before);
	});

	it("lists conversations newest updatedAt first", () => {
		const first = repos.conversations.create({
			title: "first",
			model: { providerId: asProviderId("p"), modelId: "m" },
			systemPrompt: ""
		});
		const second = repos.conversations.create({
			title: "second",
			model: { providerId: asProviderId("p"), modelId: "m" },
			systemPrompt: ""
		});
		expect(repos.conversations.list().map((c) => c.id)).toEqual([second.id, first.id]);
		repos.conversations.touch(first.id);
		expect(repos.conversations.list().map((c) => c.id)).toEqual([first.id, second.id]);
	});

	it("moves a touched conversation to the front even when updatedAt values tie", () => {
		const first = repos.conversations.create({
			title: "first",
			model: { providerId: asProviderId("p"), modelId: "m" },
			systemPrompt: ""
		});
		const second = repos.conversations.create({
			title: "second",
			model: { providerId: asProviderId("p"), modelId: "m" },
			systemPrompt: ""
		});
		// Force the same-millisecond tie that made this flaky.
		const tied = "2026-12-27T00:00:00.000Z";
		db.$client
			.prepare("UPDATE conversations SET updated_at = ?")
			.run(tied);
		expect(repos.conversations.list().map((c) => c.id)).toEqual([
			second.id,
			first.id
		]);
		repos.conversations.touch(first.id);
		expect(repos.conversations.list().map((c) => c.id)).toEqual([
			first.id,
			second.id
		]);
	});

	it("stores a provider key encrypted and never returns key material in summaries", () => {
		const created = repos.providers.create(
			providerInput({ apiKey: "plaintext-secret" })
		);
		expect(created.hasKey).toBe(true);

		const summary = repos.providers.get(created.id);
		expect(summary).not.toBeNull();
		expect(summary).toHaveProperty("hasKey", true);
		expect(summary).not.toHaveProperty("encryptedKey");
		expect(summary).not.toHaveProperty("keyIv");
		expect(summary).not.toHaveProperty("apiKey");
		expect(JSON.stringify(summary)).not.toContain("plaintext-secret");
		expect(JSON.stringify(repos.providers.list())).not.toContain("plaintext-secret");

		const raw = rawProviderRow(created.id);
		expect(raw.encrypted_key).not.toBeNull();
		expect(raw.encrypted_key).not.toContain("plaintext-secret");
		expect(
			decryptKey({ ciphertext: raw.encrypted_key!, iv: raw.key_iv! })
		).toBe("plaintext-secret");
	});

	it("treats an empty string key as no key", () => {
		const created = repos.providers.create(providerInput());
		expect(created.hasKey).toBe(false);
		const raw = rawProviderRow(created.id);
		expect(raw.encrypted_key).toBeNull();
		expect(raw.key_iv).toBeNull();
	});

	it("keeps the stored key on update with an empty key and replaces it with a new key", () => {
		const created = repos.providers.create(
			providerInput({ apiKey: "first-key" })
		);
		const before = rawProviderRow(created.id);

		repos.providers.update(created.id, providerInput({ name: "renamed" }));
		expect(rawProviderRow(created.id)).toEqual(before);
		expect(repos.providers.get(created.id)?.hasKey).toBe(true);

		repos.providers.update(
			created.id,
			providerInput({ apiKey: "second-key" })
		);
		const after = rawProviderRow(created.id);
		expect(after.encrypted_key).not.toBe(before.encrypted_key);
		expect(
			decryptKey({ ciphertext: after.encrypted_key!, iv: after.key_iv! })
		).toBe("second-key");
	});

	it("returns null for a missing provider update and false for a missing delete", () => {
		expect(
			repos.providers.update(asProviderId("missing"), providerInput())
		).toBeNull();
		expect(repos.providers.delete(asProviderId("missing"))).toBe(false);
		const created = repos.providers.create(providerInput());
		expect(repos.providers.delete(created.id)).toBe(true);
		expect(repos.providers.get(created.id)).toBeNull();
	});

	it("applies migrations only once when the database is opened again", () => {
		const reopened = createDatabase(join(dir, "test.db"));
		try {
			const rows = reopened.$client
				.prepare("SELECT name FROM __migrations ORDER BY name")
				.all() as { name: string }[];
			expect(rows.map((row) => row.name)).toEqual([
				"0000_init.sql",
				"0001_suggestions.sql",
				"0002_reply_stats.sql",
				"0003_tool_calls.sql",
				"0004_documents.sql"
			]);
			const tables = reopened.$client
				.prepare(
					"SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('providers', 'conversations', 'messages') ORDER BY name"
				)
				.all() as { name: string }[];
			expect(tables.map((table) => table.name)).toEqual([
				"conversations",
				"messages",
				"providers"
			]);
		} finally {
			closeDatabase(reopened);
		}
	});
});
