import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	asProviderId,
	type Conversation,
	type ModelRef,
	type ReplyStats,
	type StreamEvent
} from "../../src/lib/domain/types";
import { closeDatabase, createDatabase, type AppDatabase } from "../../src/lib/server/db/client";
import { createRepositories, type Repositories } from "../../src/lib/server/db/repositories";
import type { ChatProvider, ChatRequest, ProviderEvent } from "../../src/lib/server/providers/types";
import { PLATFORM_PROMPT } from "../../src/lib/server/chat/platform-prompt";
import { runChat, UnknownProviderError, type ProviderRegistry } from "../../src/lib/server/chat/run";

let dir: string;
let db: AppDatabase;
let repos: Repositories;
let savedSecret: string | undefined;

const model: ModelRef = { providerId: asProviderId("provider-1"), modelId: "model-a" };
const stats: ReplyStats = { contextTokens: 3, tokensPerSecond: 41.5, durationMs: 1234.5 };

beforeEach(() => {
	savedSecret = process.env.PROVIDER_KEY_SECRET;
	process.env.PROVIDER_KEY_SECRET = Buffer.from(randomBytes(32)).toString("base64");
	dir = mkdtempSync(join(tmpdir(), "llm-chat-run-"));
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

function makeConversation(systemPrompt = ""): Conversation {
	return repos.conversations.create({
		title: "run",
		model,
		systemPrompt
	});
}

function scriptedProvider(
	events: ProviderEvent[],
	captured?: { request?: ChatRequest }
): ChatProvider {
	return {
		async listModels() {
			return [{ id: "model-a", contextLength: null }];
		},
		async *streamChat(request: ChatRequest) {
			captured ??= {};
			captured.request = request;
			for (const event of events) {
				yield event;
			}
		}
	};
}

function registryFor(provider: ChatProvider | undefined): ProviderRegistry {
	return {
		get(id) {
			return id === model.providerId ? provider : undefined;
		}
	};
}

async function collect(iterable: AsyncIterable<StreamEvent>): Promise<StreamEvent[]> {
	const events: StreamEvent[] = [];
	for await (const event of iterable) {
		events.push(event);
	}
	return events;
}

describe("runChat", () => {
	it("persists complete content and forwards tokens on done", async () => {
		const conversation = makeConversation();
		const before = repos.conversations.get(conversation.id)?.updatedAt;
		const events = await collect(
			runChat({
				repositories: repos,
				registry: registryFor(
					scriptedProvider([
						{ type: "token", text: "Hello" },
						{ type: "token", text: ", world!" },
						{ type: "done", stats }
					])
				),
				conversation,
				content: "Say hello",
				model,
				tools: [],
				signal: new AbortController().signal
			})
		);

		expect(events).toEqual([
			{ type: "token", text: "Hello" },
			{ type: "token", text: ", world!" },
			{ type: "done", stats }
		]);
		const messages = repos.messages.listByConversation(conversation.id);
		expect(messages).toHaveLength(2);
		expect(messages[0]).toMatchObject({
			role: "user",
			content: "Say hello",
			model: null,
			status: "complete",
			stats: null
		});
		expect(messages[1]).toMatchObject({
			role: "assistant",
			content: "Hello, world!",
			model,
			status: "complete",
			stats
		});
		expect(repos.conversations.get(conversation.id)?.updatedAt).not.toBe(before);
	});

	it("persists partial content with status aborted when the signal aborts mid-stream", async () => {
		const conversation = makeConversation();
		const controller = new AbortController();
		const provider: ChatProvider = {
			async listModels() {
				return [{ id: "model-a", contextLength: null }];
			},
			async *streamChat(request: ChatRequest) {
				yield { type: "token", text: "Hello" } satisfies StreamEvent;
				// Adapters return silently once the signal aborts.
				await new Promise<void>((resolve) => {
					if (request.signal?.aborted) {
						resolve();
					} else {
						request.signal?.addEventListener("abort", () => resolve(), { once: true });
					}
				});
				return;
			}
		};

		const iterator = runChat({
			repositories: repos,
			registry: registryFor(provider),
			conversation,
			content: "Say hello",
			model,
			tools: [],
			signal: controller.signal
		})[Symbol.asyncIterator]();
		await expect(iterator.next()).resolves.toMatchObject({
			done: false,
			value: { type: "token", text: "Hello" }
		});
		controller.abort();
		await expect(iterator.next()).resolves.toMatchObject({ done: true });

		const messages = repos.messages.listByConversation(conversation.id);
		expect(messages).toHaveLength(2);
		expect(messages[1]).toMatchObject({
			role: "assistant",
			content: "Hello",
			status: "aborted",
			stats: null
		});
	});

	it("persists status error and forwards the error event", async () => {
		const conversation = makeConversation();
		const events = await collect(
			runChat({
				repositories: repos,
				registry: registryFor(
					scriptedProvider([
						{ type: "token", text: "partial" },
						{ type: "error", message: "provider exploded" }
					])
				),
				conversation,
				content: "hi",
				model,
				tools: [],
				signal: new AbortController().signal
			})
		);
		expect(events.at(-1)).toEqual({ type: "error", message: "provider exploded" });
		expect(repos.messages.listByConversation(conversation.id)[1]).toMatchObject({
			content: "partial",
			status: "error",
			stats: null
		});
	});

	it("turns a provider throw into an error event and an error row", async () => {
		const conversation = makeConversation();
		const provider: ChatProvider = {
			async listModels() {
				return [{ id: "model-a", contextLength: null }];
			},
			async *streamChat() {
				yield { type: "token", text: "before" } satisfies StreamEvent;
				throw new Error("connection reset");
			}
		};
		const events = await collect(
			runChat({
				repositories: repos,
				registry: registryFor(provider),
				conversation,
				content: "hi",
				model,
				tools: [],
				signal: new AbortController().signal
			})
		);
		expect(events.at(-1)).toEqual({ type: "error", message: "connection reset" });
		expect(repos.messages.listByConversation(conversation.id)[1]).toMatchObject({
			content: "before",
			status: "error",
			stats: null
		});
	});

	it("completes a reply without stats when the provider ends silently", async () => {
		const conversation = makeConversation();
		await collect(
			runChat({
				repositories: repos,
				registry: registryFor(scriptedProvider([{ type: "token", text: "whole" }])),
				conversation,
				content: "hi",
				model,
				tools: [],
				signal: new AbortController().signal
			})
		);
		expect(repos.messages.listByConversation(conversation.id)[1]).toMatchObject({
			content: "whole",
			status: "complete",
			stats: null
		});
	});

	it("sends stored history plus the new user message, skipping system rows and the placeholder", async () => {
		const conversation = makeConversation("be brief");
		repos.messages.append(conversation.id, {
			role: "user",
			content: "first question",
			model: null,
			status: "complete"
		});
		repos.messages.append(conversation.id, {
			role: "assistant",
			content: "first answer",
			model,
			status: "complete"
		});
		repos.messages.append(conversation.id, {
			role: "system",
			content: "should never be sent",
			model: null,
			status: "complete"
		});
		const captured: { request?: ChatRequest } = {};
		await collect(
			runChat({
				repositories: repos,
				registry: registryFor(scriptedProvider([{ type: "done", stats }], captured)),
				conversation,
				content: "second question",
				model,
				tools: [],
				signal: new AbortController().signal
			})
		);
		expect(captured.request?.messages).toEqual([
			{ role: "user", content: "first question" },
			{ role: "assistant", content: "first answer" },
			{ role: "user", content: "second question" }
		]);
		expect(captured.request?.systemPrompt).toBe(`${PLATFORM_PROMPT}\n\nbe brief`);
		expect(captured.request?.modelId).toBe("model-a");
	});

	it("sends the platform prompt alone when the conversation has no system prompt", async () => {
		const captured: { request?: ChatRequest } = {};
		await collect(
			runChat({
				repositories: repos,
				registry: registryFor(scriptedProvider([{ type: "done", stats }], captured)),
				conversation: makeConversation(),
				content: "hi",
				model,
				tools: [],
				signal: new AbortController().signal
			})
		);
		expect(captured.request?.systemPrompt).toBe(PLATFORM_PROMPT);
	});

	it("writes no rows for an unknown provider", () => {
		const conversation = makeConversation();
		expect(() =>
			runChat({
				repositories: repos,
				registry: registryFor(undefined),
				conversation,
				content: "hi",
				model,
				tools: [],
				signal: new AbortController().signal
			})
		).toThrow(UnknownProviderError);
		expect(repos.messages.listByConversation(conversation.id)).toEqual([]);
	});

	it("persists an aborted partial when the consumer abandons the generator", async () => {
		const conversation = makeConversation();
		const controller = new AbortController();
		const iterator = runChat({
			repositories: repos,
			registry: registryFor(
				scriptedProvider([
					{ type: "token", text: "partial" },
					{ type: "token", text: " never seen" },
					{ type: "done", stats }
				])
			),
			conversation,
			content: "hi",
			model,
			tools: [],
			signal: controller.signal
		})[Symbol.asyncIterator]();
		const first = await iterator.next();
		expect(first.value).toEqual({ type: "token", text: "partial" });
		// Client disconnect lands while the generator is suspended at a yield.
		controller.abort();
		await iterator.return?.();
		const messages = repos.messages.listByConversation(conversation.id);
		expect(messages[1]).toMatchObject({
			role: "assistant",
			content: "partial",
			status: "aborted"
		});
	});
});
