import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeDatabase, createDatabase, type AppDatabase } from "../../src/lib/server/db/client";
import { createRepositories, type Repositories } from "../../src/lib/server/db/repositories";
import { createProviderRegistry } from "../../src/lib/server/providers/registry";
import { runChat } from "../../src/lib/server/chat/run";

let dir: string;
let db: AppDatabase;
let repos: Repositories;
let server: Server;
let savedSecret: string | undefined;

function startMockServer(): Promise<Server> {
	const mock = createServer((request, response) => {
		if (request.method === "POST" && request.url === "/chat/completions") {
			response.writeHead(200, { "Content-Type": "text/event-stream" });
			response.write(
				'data: {"choices":[{"index":0,"delta":{"content":"Hello"},"finish_reason":null}]}\n\n'
			);
			response.write(
				'data: {"choices":[],"usage":{"prompt_tokens":5,"completion_tokens":1,"total_tokens":6}}\n\n'
			);
			response.write("data: [DONE]\n\n");
			response.end();
			return;
		}
		response.writeHead(404);
		response.end();
	});
	return new Promise((resolve, reject) => {
		mock.once("error", reject);
		mock.listen(0, "127.0.0.1", () => resolve(mock));
	});
}

beforeEach(async () => {
	savedSecret = process.env.PROVIDER_KEY_SECRET;
	process.env.PROVIDER_KEY_SECRET = Buffer.from(randomBytes(32)).toString("base64");
	dir = mkdtempSync(join(tmpdir(), "llm-chat-perf-"));
	db = createDatabase(join(dir, "test.db"));
	repos = createRepositories(db);
	server = await startMockServer();
	const port = (server.address() as AddressInfo).port;
	repos.providers.create({
		name: "mock",
		kind: "openai-compatible",
		baseUrl: `http://127.0.0.1:${port}`,
		enabled: true,
		apiKey: ""
	});
});

afterEach(async () => {
	server.closeAllConnections();
	await new Promise<void>((resolve) => server.close(() => resolve()));
	closeDatabase(db);
	rmSync(dir, { recursive: true, force: true });
	if (savedSecret === undefined) {
		delete process.env.PROVIDER_KEY_SECRET;
	} else {
		process.env.PROVIDER_KEY_SECRET = savedSecret;
	}
});

describe("chat run first-token latency", () => {
	it("delivers the first token from the mock provider in under 200 ms of server overhead", async () => {
		const registry = createProviderRegistry(db);
		const provider = registry.all()[0];
		expect(provider).toBeDefined();
		const conversation = repos.conversations.create({
			title: "perf",
			model: { providerId: provider!.id, modelId: "mock-model" },
			systemPrompt: ""
		});

		const samples: number[] = [];
		for (let runIndex = 0; runIndex < 5; runIndex += 1) {
			const start = performance.now();
			const iterator = runChat({
				repositories: repos,
				registry,
				conversation,
				content: "Say hello",
				model: { providerId: provider!.id, modelId: "mock-model" },
				tools: [],
				signal: new AbortController().signal
			})[Symbol.asyncIterator]();
			const first = await iterator.next();
			samples.push(performance.now() - start);
			expect(first.value).toEqual({ type: "token", text: "Hello" });
			// Drain so the run actually persists, not just the first token.
			for await (const event of { [Symbol.asyncIterator]: () => iterator }) {
				expect(event.type).not.toBe("error");
			}
		}
		const sorted = [...samples].sort((a, b) => a - b);
		const median = sorted[Math.floor(sorted.length / 2)]!;
		console.log(
			`first-token latency: median ${median.toFixed(1)} ms, range ${sorted[0]!.toFixed(1)}-${sorted.at(-1)!.toFixed(1)} ms over ${samples.length} runs`
		);
		expect(median).toBeLessThan(200);
		const last = repos.messages.listByConversation(conversation.id).at(-1);
		expect(last).toMatchObject({ content: "Hello", status: "complete" });
	});
});
