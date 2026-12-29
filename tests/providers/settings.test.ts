import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	asConversationId,
	asProviderId,
	type ProviderInput,
	type ProviderSummary
} from "../../src/lib/domain/types";
import { closeDatabase, getDatabase, type AppDatabase } from "../../src/lib/server/db/client";
import { createRepositories } from "../../src/lib/server/db/repositories";
import { getChatRegistry } from "../../src/lib/server/chat/registry";
import {
	GET as listProviders,
	POST as createProvider
} from "../../src/routes/api/providers/+server";
import {
	DELETE as deleteProvider,
	PATCH as setPermission,
	PUT as updateProvider
} from "../../src/routes/api/providers/[id]/+server";
import { POST as testProvider } from "../../src/routes/api/providers/[id]/test/+server";
import { GET as getConversation } from "../../src/routes/api/conversations/[id]/+server";

const SECRET = "sk-test-secret-12345";
const NEW_KEY = "sk-replacement-secret-67890";

let dir: string;
let db: AppDatabase;
let server: Server;
let baseUrl: string;
let savedSecret: string | undefined;

function startMockServer(): Promise<Server> {
	const mock = createServer((request, response) => {
		if (request.method === "GET" && request.url === "/models") {
			response.writeHead(200, { "Content-Type": "application/json" });
			response.end(JSON.stringify({ data: [{ id: "mock-model" }, { id: "mock-model-2" }] }));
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
	dir = mkdtempSync(join(tmpdir(), "llm-chat-settings-"));
	process.env.DATABASE_PATH = join(dir, "test.db");
	server = await startMockServer();
	baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	db = getDatabase();
});

afterEach(async () => {
	server.closeAllConnections();
	await new Promise<void>((resolve) => server.close(() => resolve()));
	closeDatabase(db);
	rmSync(dir, { recursive: true, force: true });
	delete process.env.DATABASE_PATH;
	if (savedSecret === undefined) {
		delete process.env.PROVIDER_KEY_SECRET;
	} else {
		process.env.PROVIDER_KEY_SECRET = savedSecret;
	}
});

function jsonRequest(method: string, body?: unknown): Request {
	return new Request("http://localhost/api/providers", {
		method,
		headers: { "Content-Type": "application/json" },
		...(body === undefined ? {} : { body: JSON.stringify(body) })
	});
}

async function readJson(response: Response): Promise<{
	status: number;
	text: string;
	body: Record<string, unknown> | null;
}> {
	const text = await response.text();
	expect(text).not.toContain(SECRET);
	expect(text).not.toContain(NEW_KEY);
	return { status: response.status, text, body: text ? JSON.parse(text) : null };
}

function defaultInput(overrides: Partial<ProviderInput> = {}): ProviderInput {
	return {
		name: "mock",
		kind: "openai-compatible",
		baseUrl,
		enabled: true,
		apiKey: SECRET,
		...overrides
	};
}

async function createViaApi(input: ProviderInput): Promise<ProviderSummary> {
	const result = await readJson(await createProvider({ request: jsonRequest("POST", input) }));
	expect(result.status).toBe(201);
	return result.body as unknown as ProviderSummary;
}

describe("provider settings API", () => {
	it("creates a provider as a summary without the key and lists it", async () => {
		const created = await createViaApi(defaultInput());
		expect(created.id).toBeTruthy();
		expect(created).toMatchObject({
			name: "mock",
			kind: "openai-compatible",
			baseUrl,
			enabled: true,
			hasKey: true
		});
		expect("apiKey" in created).toBe(false);

		const listed = await readJson(await listProviders());
		expect(listed.status).toBe(200);
		expect((listed.body as unknown as ProviderSummary[]).map((entry) => entry.id)).toContain(
			created.id
		);
	});

	it("preserves the stored key when update sends an empty apiKey", async () => {
		const created = await createViaApi(defaultInput());
		const updated = await readJson(
			await updateProvider({
				request: jsonRequest("PUT", defaultInput({ apiKey: "" })),
				params: { id: created.id }
			})
		);
		expect(updated.status).toBe(200);
		expect(updated.body).toMatchObject({ id: created.id, hasKey: true });

		const runtime = createRepositories(db).providers
			.listRuntime()
			.find((entry) => entry.id === created.id);
		expect(runtime?.apiKey).toBe(SECRET);
	});

	it("replaces the stored key when update sends a new apiKey", async () => {
		const created = await createViaApi(defaultInput());
		const updated = await readJson(
			await updateProvider({
				request: jsonRequest("PUT", defaultInput({ apiKey: NEW_KEY })),
				params: { id: created.id }
			})
		);
		expect(updated.status).toBe(200);

		const runtime = createRepositories(db).providers
			.listRuntime()
			.find((entry) => entry.id === created.id);
		expect(runtime?.apiKey).toBe(NEW_KEY);
	});

	it("lets a provider read documents only through its own endpoint", async () => {
		const created = await createViaApi(
			defaultInput({ readsDocuments: true } as Partial<ProviderInput>)
		);
		expect(created.readsDocuments).toBe(false);
		const stored = () => createRepositories(db).providers.get(created.id)?.readsDocuments;
		const permit = async (body: unknown, id: string = created.id) =>
			readJson(await setPermission({ request: jsonRequest("PATCH", body), params: { id } }));
		const save = (extra: object) =>
			updateProvider({
				request: jsonRequest("PUT", { ...defaultInput({ name: "renamed", apiKey: "" }), ...extra }),
				params: { id: created.id }
			});

		await save({ readsDocuments: true });
		expect(stored()).toBe(false);

		const permitted = await permit({ readsDocuments: true });
		expect(permitted).toMatchObject({
			status: 200,
			body: { id: created.id, name: "renamed", hasKey: true, readsDocuments: true }
		});
		await save({ readsDocuments: false });
		expect(stored()).toBe(true);

		await permit({ readsDocuments: false });
		expect(stored()).toBe(false);

		expect((await permit({})).status).toBe(400);
		expect((await permit({ readsDocuments: "yes" })).status).toBe(400);
		expect((await permit({ readsDocuments: true }, "missing")).status).toBe(404);
	});

	it("removes a disabled provider from the chat registry", async () => {
		const created = await createViaApi(defaultInput());
		expect(getChatRegistry().get(created.id)).toBeDefined();

		const updated = await readJson(
			await updateProvider({
				request: jsonRequest("PUT", defaultInput({ enabled: false, apiKey: "" })),
				params: { id: created.id }
			})
		);
		expect(updated.status).toBe(200);
		expect(getChatRegistry().get(asProviderId(created.id))).toBeUndefined();
	});

	it("tests a provider and returns its models quickly", async () => {
		const created = await createViaApi(defaultInput());
		const start = performance.now();
		const result = await readJson(
			await testProvider({ params: { id: created.id } })
		);
		expect(performance.now() - start).toBeLessThan(500);
		expect(result.status).toBe(200);
		expect(result.body).toEqual({ ok: true, models: ["mock-model", "mock-model-2"] });
	});

	it("tests a disabled provider against the stored row", async () => {
		const created = await createViaApi(defaultInput({ enabled: false }));
		const result = await readJson(await testProvider({ params: { id: created.id } }));
		expect(result.status).toBe(200);
		expect(result.body).toEqual({ ok: true, models: ["mock-model", "mock-model-2"] });
	});

	it("returns ok false for a test against a closed port", async () => {
		const created = await createViaApi(defaultInput({ baseUrl: "http://127.0.0.1:1" }));
		const result = await readJson(await testProvider({ params: { id: created.id } }));
		expect(result.status).toBe(200);
		expect(result.body).toMatchObject({ ok: false });
		expect(typeof (result.body as { message: unknown }).message).toBe("string");
		expect((result.body as { message: string }).message).not.toBe("");
	});

	it("returns 404 for test, update, and delete on a missing id", async () => {
		expect((await readJson(await testProvider({ params: { id: "missing" } }))).status).toBe(404);
		expect(
			(
				await readJson(
					await updateProvider({
						request: jsonRequest("PUT", defaultInput()),
						params: { id: "missing" }
					})
				)
			).status
		).toBe(404);
		expect(
			(await readJson(await deleteProvider({ params: { id: "missing" } }))).status
		).toBe(404);
	});

	it("rejects invalid bodies and invalid base URLs with 400", async () => {
		expect(
			(await readJson(await createProvider({ request: jsonRequest("POST", {}) }))).status
		).toBe(400);
		expect(
			(
				await readJson(
					await createProvider({
						request: jsonRequest("POST", defaultInput({ baseUrl: "not-a-url" }))
					})
				)
			).status
		).toBe(400);
	});

	it("deletes a provider without touching its conversations or messages", async () => {
		const created = await createViaApi(defaultInput());
		const repos = createRepositories(db);
		const conversation = repos.conversations.create({
			title: "Keep me",
			model: { providerId: created.id, modelId: "mock-model" },
			systemPrompt: ""
		});
		repos.messages.append(asConversationId(conversation.id), {
			role: "user",
			content: "hello",
			model: { providerId: created.id, modelId: "mock-model" },
			status: "complete"
		});

		const deleted = await readJson(await deleteProvider({ params: { id: created.id } }));
		expect(deleted.status).toBe(204);
		expect(deleted.text).toBe("");

		const listed = await readJson(await listProviders());
		expect((listed.body as unknown as ProviderSummary[]).map((entry) => entry.id)).not.toContain(
			created.id
		);

		const fetched = await readJson(await getConversation({ params: { id: conversation.id } }));
		expect(fetched.status).toBe(200);
		expect(fetched.body).toMatchObject({
			conversation: { id: conversation.id, title: "Keep me" }
		});
		expect((fetched.body as { messages: unknown[] }).messages).toHaveLength(1);
	});
});
