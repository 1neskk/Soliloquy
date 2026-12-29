import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeDatabase, createDatabase, type AppDatabase } from "../../src/lib/server/db/client";
import { createRepositories, type Repositories } from "../../src/lib/server/db/repositories";
import { createProviderRegistry } from "../../src/lib/server/providers/registry";

let dir: string;
let db: AppDatabase;
let repos: Repositories;
let savedSecret: string | undefined;

beforeEach(() => {
	savedSecret = process.env.PROVIDER_KEY_SECRET;
	process.env.PROVIDER_KEY_SECRET = Buffer.from(randomBytes(32)).toString("base64");
	dir = mkdtempSync(join(tmpdir(), "llm-chat-registry-"));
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

describe("provider registry", () => {
	it("exposes only enabled providers and decrypts stored keys", () => {
		const openai = repos.providers.create({
			name: "local",
			kind: "openai-compatible",
			baseUrl: "http://localhost:1234/v1",
			enabled: true,
			apiKey: "local-secret"
		});
		const anthropic = repos.providers.create({
			name: "cloud",
			kind: "anthropic-compatible",
			baseUrl: "https://api.anthropic.com",
			enabled: true,
			apiKey: ""
		});
		repos.providers.create({
			name: "disabled",
			kind: "openai-compatible",
			baseUrl: "http://localhost:9999/v1",
			enabled: false,
			apiKey: "unused"
		});

		const runtime = repos.providers.listRuntime();
		expect(runtime).toHaveLength(2);
		expect(runtime[0]).toMatchObject({
			id: openai.id,
			name: "local",
			apiKey: "local-secret"
		});
		expect(runtime[1]).toMatchObject({ id: anthropic.id, apiKey: null });

		const registry = createProviderRegistry(db);
		expect(registry.all()).toHaveLength(2);
		expect(registry.all().map((entry) => entry.id)).toEqual([openai.id, anthropic.id]);
		expect(registry.get(openai.id)).toBeDefined();
		expect(registry.get(anthropic.id)).toBeDefined();
	});

	it("removes a provider after disabling and reload, and restores it after re-enabling", () => {
		const provider = repos.providers.create({
			name: "local",
			kind: "openai-compatible",
			baseUrl: "http://localhost:1234/v1",
			enabled: true,
			apiKey: "local-secret"
		});
		const registry = createProviderRegistry(db);
		expect(registry.get(provider.id)).toBeDefined();

		repos.providers.update(provider.id, {
			name: "local",
			kind: "openai-compatible",
			baseUrl: "http://localhost:1234/v1",
			enabled: false,
			apiKey: ""
		});
		expect(registry.get(provider.id)).toBeDefined();
		registry.reload();
		expect(registry.get(provider.id)).toBeUndefined();
		expect(registry.all()).toHaveLength(0);

		repos.providers.update(provider.id, {
			name: "local",
			kind: "openai-compatible",
			baseUrl: "http://localhost:1234/v1",
			enabled: true,
			apiKey: ""
		});
		registry.reload();
		expect(registry.get(provider.id)).toBeDefined();
		expect(registry.all()).toHaveLength(1);
	});

	it("throws when a stored key cannot be decrypted", () => {
		repos.providers.create({
			name: "local",
			kind: "openai-compatible",
			baseUrl: "http://localhost:1234/v1",
			enabled: true,
			apiKey: "local-secret"
		});
		db.$client
			.prepare("UPDATE providers SET encrypted_key = 'not-a-valid-key' WHERE name = 'local'")
			.run();

		expect(() => repos.providers.listRuntime()).toThrow();
		expect(() => createProviderRegistry(db)).toThrow();
	});
});
