import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDatabase, createDatabase, type AppDatabase } from "../../src/lib/server/db/client";
import { createRepositories } from "../../src/lib/server/db/repositories";
import { createProviderRegistry } from "../../src/lib/server/providers/registry";
import type { ProviderEvent } from "../../src/lib/server/providers/types";

let dir: string;
let db: AppDatabase;
let server: Server | undefined;
let savedSecret: string | undefined;

function startMockServer(): Promise<Server> {
	const mock = createServer((request, response) => {
		if (request.method === "GET" && request.url === "/models") {
			response.writeHead(200, { "Content-Type": "application/json" });
			response.end(JSON.stringify({ data: [{ id: "mock-model" }, { id: "mock-model-2" }] }));
			return;
		}
		if (request.method === "POST" && request.url === "/chat/completions") {
			response.writeHead(200, { "Content-Type": "text/event-stream" });
			response.write(
				'data: {"choices":[{"index":0,"delta":{"content":"Hello"},"finish_reason":null}]}\n\n'
			);
			response.write(
				'data: {"choices":[{"index":0,"delta":{"content":", world!"},"finish_reason":"stop"}]}\n\n'
			);
			response.write(
				'data: {"choices":[],"usage":{"prompt_tokens":5,"completion_tokens":3,"total_tokens":8}}\n\n'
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

beforeEach(() => {
	savedSecret = process.env.PROVIDER_KEY_SECRET;
	process.env.PROVIDER_KEY_SECRET = Buffer.from(randomBytes(32)).toString("base64");
	dir = mkdtempSync(join(tmpdir(), "llm-chat-live-"));
	db = createDatabase(join(dir, "test.db"));
});

afterEach(async () => {
	vi.useRealTimers();
	if (server) {
		await new Promise<void>((resolve) => server?.close(() => resolve()));
		server = undefined;
	}
	closeDatabase(db);
	rmSync(dir, { recursive: true, force: true });
	if (savedSecret === undefined) {
		delete process.env.PROVIDER_KEY_SECRET;
	} else {
		process.env.PROVIDER_KEY_SECRET = savedSecret;
	}
});

describe("provider registry against a live mock server", () => {
	it("lists models and streams tokens through the registry", async () => {
		vi.useFakeTimers({ toFake: ["performance"] });
		server = await startMockServer();
		const port = (server.address() as AddressInfo).port;
		const provider = createRepositories(db).providers.create({
			name: "mock",
			kind: "openai-compatible",
			baseUrl: `http://127.0.0.1:${port}`,
			enabled: true,
			apiKey: ""
		});

		const registry = createProviderRegistry(db);
		const resolved = registry.get(provider.id);
		expect(resolved).toBeDefined();
		await expect(resolved?.listModels()).resolves.toEqual([
			{ id: "mock-model", contextLength: null },
			{ id: "mock-model-2", contextLength: null }
		]);

		const events: ProviderEvent[] = [];
		for await (const event of resolved?.streamChat({
			modelId: "mock-model",
			messages: [{ role: "user", content: "Say hello" }]
		}) ?? []) {
			events.push(event);
		}
		expect(events).toEqual([
			{ type: "token", text: "Hello" },
			{ type: "token", text: ", world!" },
			{
				type: "done",
				stats: { contextTokens: 8, tokensPerSecond: null, durationMs: 0 }
			}
		]);
	});
});
