import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeDatabase, createDatabase, type AppDatabase } from "../../src/lib/server/db/client";
import { createRepositories, type Repositories } from "../../src/lib/server/db/repositories";
import { asProviderId } from "../../src/lib/domain/types";

let dir: string;
let db: AppDatabase;
let repos: Repositories;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "llm-chat-perf-"));
	db = createDatabase(join(dir, "test.db"));
	repos = createRepositories(db);
});

afterEach(() => {
	closeDatabase(db);
	rmSync(dir, { recursive: true, force: true });
});

describe("history read performance", () => {
	it("reads 200 messages in under 50 ms", () => {
		const conversation = repos.conversations.create({
			title: "perf",
			model: { providerId: asProviderId("p"), modelId: "m" },
			systemPrompt: ""
		});
		for (let index = 0; index < 200; index += 1) {
			repos.messages.append(conversation.id, {
				role: index % 2 === 0 ? "user" : "assistant",
				content: `message ${index}`,
				model: null,
				status: "complete"
			});
		}

		const start = performance.now();
		const history = repos.messages.listByConversation(conversation.id);
		const elapsed = performance.now() - start;

		expect(history).toHaveLength(200);
		expect(history[0]?.content).toBe("message 0");
		expect(history[199]?.content).toBe("message 199");
		console.log(`200-message listByConversation took ${elapsed.toFixed(2)} ms`);
		expect(elapsed).toBeLessThan(50);
	});
});
