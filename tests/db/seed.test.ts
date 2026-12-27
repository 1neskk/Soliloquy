import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeDatabase, createDatabase, type AppDatabase } from "../../src/lib/server/db/client";
import { createRepositories } from "../../src/lib/server/db/repositories";
import { decryptKey } from "../../src/lib/server/crypto";
import { seedProviders } from "../../src/lib/server/providers/seed";

let dir: string;
let db: AppDatabase;
let savedSecret: string | undefined;
let savedKey: string | undefined;

function writeConfig(config: unknown): string {
	const path = join(dir, "providers.json");
	writeFileSync(path, JSON.stringify(config));
	return path;
}

beforeEach(() => {
	savedSecret = process.env.PROVIDER_KEY_SECRET;
	savedKey = process.env.SEED_TEST_KEY;
	process.env.PROVIDER_KEY_SECRET = Buffer.from(randomBytes(32)).toString("base64");
	process.env.SEED_TEST_KEY = "seeded-secret";
	dir = mkdtempSync(join(tmpdir(), "llm-chat-seed-"));
	db = createDatabase(join(dir, "test.db"));
});

afterEach(() => {
	closeDatabase(db);
	rmSync(dir, { recursive: true, force: true });
	if (savedSecret === undefined) {
		delete process.env.PROVIDER_KEY_SECRET;
	} else {
		process.env.PROVIDER_KEY_SECRET = savedSecret;
	}
	if (savedKey === undefined) {
		delete process.env.SEED_TEST_KEY;
	} else {
		process.env.SEED_TEST_KEY = savedKey;
	}
});

describe("seedProviders", () => {
	it("inserts each config entry once and is a no-op on a second run", () => {
		const path = writeConfig([
			{
				name: "local",
				kind: "openai-compatible",
				baseUrl: "http://localhost:1234/v1",
				apiKeyEnv: "SEED_TEST_KEY"
			},
			{
				name: "cloud",
				kind: "anthropic-compatible",
				baseUrl: "https://api.anthropic.com",
				enabled: false
			}
		]);

		seedProviders(db, path);
		const providers = createRepositories(db).providers.list();
		expect(providers).toHaveLength(2);
		expect(providers[0]).toMatchObject({
			name: "local",
			enabled: true,
			hasKey: true
		});
		expect(providers[1]).toMatchObject({ name: "cloud", enabled: false, hasKey: false });
		expect(JSON.stringify(providers)).not.toContain("seeded-secret");

		const raw = db.$client
			.prepare("SELECT encrypted_key, key_iv FROM providers WHERE name = 'local'")
			.get() as { encrypted_key: string; key_iv: string };
		expect(decryptKey({ ciphertext: raw.encrypted_key, iv: raw.key_iv })).toBe(
			"seeded-secret"
		);

		seedProviders(db, path);
		expect(createRepositories(db).providers.list()).toHaveLength(2);
	});

	it("throws naming the variable when apiKeyEnv is not set", () => {
		const path = writeConfig([
			{
				name: "local",
				kind: "openai-compatible",
				baseUrl: "http://localhost:1234/v1",
				apiKeyEnv: "SEED_MISSING_VAR"
			}
		]);
		expect(() => seedProviders(db, path)).toThrow(/SEED_MISSING_VAR/);
	});

	it("rejects an entry with an unknown kind", () => {
		const path = writeConfig([
			{ name: "bad", kind: "gemini", baseUrl: "https://example.com" }
		]);
		expect(() => seedProviders(db, path)).toThrow();
	});
});
