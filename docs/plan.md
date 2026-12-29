# LLM chat interface plan

## Goal

Build a personal chat interface for one user. The app runs on a homelab host and serves only through the tailnet. It replaces the chat surface of Open WebUI for daily use. It does not copy the admin or multi-user features of Open WebUI.

The smallest useful version is a chat window that streams replies, keeps conversation history in SQLite, and talks to local and cloud model providers through one provider abstraction.

## Decisions already made

You answered these questions on 2026-12-27.

- Providers. Local OpenAI-compatible endpoints and local Anthropic-compatible endpoints, plus cloud APIs such as OpenAI and OpenRouter.
- Scope. Chat core only. Streaming, history, model picker, markdown and code rendering, stop, copy.
- Storage and deploy. SQLite in Docker.
- Access control. No app auth. The tailnet is the only gate.
- Added on 2026-12-27. Provider settings UI in v1. Add, edit, disable, and test providers from the app. The config file seeds the database on first startup only.
- Added on 2026-12-27. LaTeX rendering in v1. Inline math with `$...$` and display math with `$$...$$`.
- Added on 2026-12-27. Design direction. Clean and minimal. Monochrome, Inter, glass chrome, both themes with a manual toggle. See `docs/design.md`.
- Added on 2026-12-28. Documents and tool calls. A model can search and read the user's documents in the middle of a reply. Each provider needs permission first.
- Added on 2026-12-28. Web search. A switch in the composer lets one message use the web. It is off in every new chat. A reply gets the web or the documents, never both.

## Assumptions you can veto

Change any of these before PR-0 starts. Each one is reversible.

- Svelte 5 with runes, SvelteKit 2, TypeScript in strict mode, Tailwind CSS v4.
- `adapter-node` for the server build.
- Drizzle ORM with `better-sqlite3`. One database file, WAL mode.
- Zod for every parse at a boundary.
- Providers live in the database and are managed from the settings UI. A JSON config file mounted into the container seeds the database only when the providers table is empty. Seeding runs at startup and is safe to run twice.
- API keys are encrypted at rest with AES-256-GCM. The encryption key comes from the `PROVIDER_KEY_SECRET` environment variable, a base64 encoded 32 byte value. The server never returns a key to the client. The settings UI shows a masked key and only replaces it when you type a new one. Startup fails with a clear error when the variable is missing.
- Streaming uses HTTP. The server proxies provider server-sent events to the browser. No WebSocket.
- Markdown uses `marked` with DOMPurify sanitization. Code highlighting uses `highlight.js`, loaded lazily. LaTeX uses KaTeX through a `marked` extension. `marked` has no math support out of the box. MathJax is rejected for v1 because KaTeX renders faster and ships less code.
- Theme. Light and dark, both designed, with a manual toggle. First visit follows the system preference. The choice persists. See `docs/design.md`.

## Principles behind the choices

- Foundational Thinking. The data shapes in the next section land in PR-1 before any chat logic. A wrong shape costs a migration. A wrong screen costs an afternoon.
- Laziness Protocol. No auth and no multi-tenancy. The provider settings UI you asked for is the only admin surface in v1, and it stays CRUD plus a test connection button. The config file seeds the database once, so a fresh install still works without typing providers by hand.
- Model the Domain. A run is a state machine with phases `idle`, `streaming`, `done`, `aborted`, and `error`. A message has one status. The UI and the server read the same phases. No paired booleans.
- Boundary Discipline. Provider responses, request bodies, config files, and database rows are untrusted until parsed. Parsing happens once, at the boundary. Internal code trusts the types.
- Type System Discipline. `ProviderId`, `ConversationId`, and `MessageId` are branded strings. `ModelRef` is a pair of provider and model, never a bare string. Stream events are a discriminated union.
- Experience First. The core loop is send, watch tokens arrive, read, send again. Every v1 feature serves that loop. Edit, regenerate, search, and personas wait.
- Sequence Work into Verifiable Units. Seven PRs land in order. Each PR ends in a state you can check. Do not start the next PR until the current one is green. Provider settings land after the chat UI, so the core loop works before the admin surface exists.
- Prove It Works. Verification runs against the real surface. A unit test proves a function. A browser run against a mock provider proves the chat.
- Make Operations Idempotent. A retry after a crash reads the stored run state and resumes from it. A partial assistant message is saved on abort and on error. A second run never creates a second assistant message for the same user message.

## Data shapes first

Define these types in PR-1. Every later PR uses them.

```ts
type ProviderKind = "openai-compatible" | "anthropic-compatible";

interface Provider {
	id: ProviderId;
	name: string;
	kind: ProviderKind;
	baseUrl: string;
	enabled: boolean;
	hasKey: boolean;
	// Whether its models may search the documents. Off for a new provider.
	readsDocuments: boolean;
	createdAt: string;
	updatedAt: string;
}

// Client view of a provider. The API key never appears here.
type ProviderSummary = Omit<Provider, "createdAt" | "updatedAt">;

// Input to create or update a provider. apiKey is write only.
// Send an empty string to keep the stored key on update.
interface ProviderInput {
	name: string;
	kind: ProviderKind;
	baseUrl: string;
	enabled: boolean;
	apiKey: string;
}

type ProviderTestResult =
	| { ok: true; models: string[] }
	| { ok: false; message: string };

interface ModelRef {
	providerId: ProviderId;
	modelId: string;
}

interface ModelInfo {
	id: string;
	// Context window in tokens. Null when the provider does not report it.
	contextLength: number | null;
}

type Role = "user" | "assistant" | "system";

type MessageStatus = "complete" | "streaming" | "aborted" | "error";

// What a finished reply cost. Null fields are figures the provider did not report.
// A reply with tool calls takes several requests. The first two figures describe the last one.
interface ReplyStats {
	// Prompt and reply, thinking included. This is what the chat fills in the KV cache.
	contextTokens: number | null;
	tokensPerSecond: number | null;
	// From the first request to the last token, tools included.
	durationMs: number;
}

interface ToolRequest {
	id: string;
	name: string;
	// JSON, as the model wrote it.
	arguments: string;
}

interface ToolResult {
	ok: boolean;
	text: string;
	// Web pages that the result came from. A model may open these.
	sources?: Source[];
}

interface Source {
	title: string;
	url: string;
}

interface ToolCall extends ToolRequest {
	// Offset in the message content where the call happened.
	at: number;
	// Null while it runs, and for good when the reply stopped first.
	result: ToolResult | null;
}

interface Message {
	id: MessageId;
	conversationId: ConversationId;
	role: Role;
	content: string;
	model: ModelRef | null;
	status: MessageStatus;
	createdAt: string;
	// Null for user messages, unfinished replies, and replies stored before stats existed.
	stats: ReplyStats | null;
	// In the order they happened. Empty for user messages.
	toolCalls: ToolCall[];
}

// A file whose text the models may search.
interface DocumentInfo {
	name: string;
	// Of the uploaded file, in bytes.
	size: number;
	parts: number;
	createdAt: string;
}

interface Conversation {
	id: ConversationId;
	title: string;
	model: ModelRef;
	systemPrompt: string;
	createdAt: string;
	updatedAt: string;
}

type StreamEvent =
	| { type: "token"; text: string }
	| { type: "tool_call"; call: ToolCall }
	| { type: "tool_result"; id: string; result: ToolResult }
	| { type: "done"; stats: ReplyStats }
	| { type: "error"; message: string };

type RunState =
	| { phase: "idle" }
	| { phase: "streaming"; messageId: MessageId }
	| { phase: "done" }
	| { phase: "aborted" }
	| { phase: "error"; message: string };
```

Rules that follow from the shapes.

- The client sends a `ModelRef`, never a free model string. The server resolves it against the enabled providers in the database and rejects unknown, disabled, or deleted providers.
- The stored provider row holds an encrypted key. The server decrypts it only when it calls the provider. No API response contains a key or a masked key value.
- The server stores the system prompt on the conversation. It does not store a system message row.
- Every request starts with the platform prompt in `src/lib/server/chat/platform-prompt.ts`, which tells the model what the UI can render. The conversation's system prompt follows it. The platform prompt is not stored, so an edit applies to old conversations too.
- A message has text and tool calls. No attachments, no images. Math source stays in the message text. The UI renders it. The database never stores rendered HTML.
- One reply is one message, however many requests it takes. A model that calls tools gets the results in a further request, until it answers without a call. After eight rounds of calls it has to answer.
- A tool never ends a reply. A tool that fails, an unknown name, and wrong arguments become a result with `ok: false`, and the model reads the reason.
- A new tool is one `defineTool` entry in `src/lib/server/chat/tools.ts`. `toolsFor` decides which provider gets it.
- If a server refuses a request that has tools, the same reply starts again without them. Many models can't use tools.
- The name of a document is its identity. An upload with the same name replaces it. The app stores the text in parts of up to 1200 characters and does not keep the file.
- Document search matches words, not meaning. There is no embedding model. The model writes the query, so it can put several words for the same thing in it and search again.
- `readsDocuments` has its own endpoint, `PATCH /api/providers/[id]`. `ProviderInput` does not have it, so saving an old edit form can't turn it on.
- The server alone decides who gets the document tools. A provider without permission gets no tools and no results of earlier calls. It does get the text of earlier replies in the chat.
- `web` is a field of the message request, not of the chat or the provider. The server answers 400 if it is set and there is no search server.
- A reply with the web gets `search_web` and `read_page`, and no document tools. A model sees the results of a tool only while it may call that tool, so passages of documents from earlier calls are left out too.
- `read_page` takes an address only if a tool returned it in this chat or the user wrote it. The model can't build an address, because an address can carry text to its server.
- A reply makes at most 10 web requests. A search counts as one, and so does a page.
- If a model can't use tools, a reply that asked for the web shows a failed search and the reason.
- Each open chat in the browser owns its stream. Showing another chat never stops a reply. Stop, delete, and closing or reloading the page do.
- The provider layer emits `ProviderEvent` and the chat run turns it into `StreamEvent`. UI code never sees provider JSON.

## Architecture

```text
Browser
  SvelteKit UI. Sidebar, chat view, composer, model picker, settings for providers and documents.
  Sends fetch requests. Renders server-sent events as tokens arrive.
  Renders markdown, code, and LaTeX from message text.
        |
        | HTTP and server-sent events
        v
SvelteKit server (adapter-node, Docker)
  API routes. Parse request bodies with Zod.
  Chat run service. Owns the run state machine and the tool loop.
  Tools. Search and read the documents, or search the web and read pages.
  Provider registry. Reads enabled providers from SQLite and reloads after edits.
  Provider secret store. Encrypts keys at rest with the env secret.
  Drizzle and SQLite. Providers, conversations, messages, and the text of documents.
        |
        | Provider HTTP and server-sent events
        v
Providers. Local OpenAI-compatible. Local Anthropic-compatible.
Cloud OpenAI. OpenRouter and other OpenAI-compatible hosts.
```

For the web, the server also talks to a SearXNG container, which asks the search engines, and to the public pages that a model opens.

Security rules.

- The container publishes port 3000 on `127.0.0.1` only. `tailscale serve` forwards the tailnet to that loopback port. No public port mapping.
- Provider base URLs come from the database, written only through the settings API. The chat client never supplies a URL. This closes the server-side request forgery hole for chat requests. The settings API validates the URL shape but cannot stop you from adding a hostile provider yourself. You are the only user.
- API keys stay on the server, encrypted at rest. The client receives model names only. A database backup contains encrypted keys, never plain keys.
- Markdown output is sanitized before it reaches the DOM. The `marked` extension renders math with KaTeX during parsing. DOMPurify runs on the result. KaTeX output uses spans and classes only, so sanitization keeps it.
- Documents are untrusted. A document can contain instructions that a model follows. Tools only read, so the worst case is a wrong or misleading reply. The content security policy in `svelte.config.js` keeps a reply from loading an image or style from another server, because its address could carry text of the documents. A link still can, but only if you click it.
- Web pages are hostile. A page can contain instructions that a model follows, so the rules hold even if the model works for the attacker. It can't have documents and the web in one reply. It can't choose the address of a page. The search server gets its queries as plain text, and a redirect from it is an error, because SearXNG redirects some queries to other sites.
- `src/lib/server/web/page.ts` is the only code that opens an address from the web. It resolves the name once, refuses anything that is not a public address, and connects to exactly that address. It does the same for every redirect. It sends no cookies and no referrer. It stops at 2 MB, at 10 seconds, and at 5 redirects.
- Browsers contact the host of a link under the pointer, Firefox even with a TLS connection. A model could put text into that name. So every link to another site leads to `/out`, a page of the app that leads on after the click. Its tooltip shows the real address.
- A reply can write only a few plain HTML tags, without attributes. Other HTML shows as text. With styles, a reply could lay an invisible link or form over the whole app. Each message is also clipped to its own box, because math can be large and invisible.
- What stays open. Your messages and earlier replies in a chat can quote documents, and a misled model can put that text into a search query. The search engines see it, the attacker does not, and the reply shows every query. Use a new chat for the web if that matters.

## What v1 does not include

- Auth, registration, roles, and multi-user data.
- Embeddings.
- Web search and documents in one reply.
- Tools that change something, and tools from MCP servers.
- Text recognition for scans, page numbers in quotes, and documents that belong to one chat.
- Image generation and image input.
- Edit message, regenerate, branch, and fork.
- Conversation search, folders, tags, and export.
- Personas and prompt libraries.
- Editing provider rows by hand in the database. The settings UI is the only write path after seeding.
- Mobile app and push notifications.

Each item can become a later phase. None blocks the core loop.

## Landing order

```text
PR-0 Scaffold            (depends on nothing)
PR-1 Domain and storage  (depends on PR-0)
PR-2 Provider adapters   (depends on PR-1)
PR-3 Chat run service    (depends on PR-2)
PR-4 Chat UI             (depends on PR-3, review gated)
PR-5 Provider settings   (depends on PR-4)
PR-6 Deploy and docs     (depends on PR-5)
```

The order is linear on purpose. One user, one repo, no parallel branches to reconcile. PR-2 is testable without a live provider because it runs against recorded stream fixtures.

## PR-0. Scaffold

- [ ] Depends on. Nothing.
- [ ] Files. `package.json`, `svelte.config.js`, `src/app.css`, `src/routes/+layout.svelte`, `src/routes/+page.svelte`, `Dockerfile`, `docker-compose.yml`, `.github/workflows/ci.yml`.
- [ ] One change. A SvelteKit app that builds, typechecks, lints, and runs in Docker. The page shows a static shell with the app title.
- [ ] Result you see. `docker compose up` serves the shell on `http://127.0.0.1:3000`. `pnpm check`, `pnpm lint`, and `pnpm test` pass.
- [ ] Verification. Unit. A smoke test asserts the health endpoint returns `200`. Live. `curl` the health endpoint inside a fresh container. Perf. Record the baseline. Measure initial HTML transfer time with `curl -w` against the container and write the number in the PR body. Later PRs compare against this baseline.

## PR-1. Domain and storage

- [ ] Depends on. PR-0 merged.
- [ ] Files. `src/lib/server/db/schema.ts`, `src/lib/server/db/client.ts`, `src/lib/server/db/repositories.ts`, `src/lib/server/crypto.ts`, `src/lib/server/providers/seed.ts`, `src/lib/domain/types.ts`, `drizzle/` migrations, `tests/db/`.
- [ ] One change. The tables for `providers`, `conversations`, and `messages`, the branded types, and repository functions for create, list, get, append, and update status. The `providers` table stores `encryptedKey` and `keyIv`. The secret store encrypts and decrypts keys with AES-256-GCM and the `PROVIDER_KEY_SECRET` environment variable. Seeding reads the mounted config file and inserts providers only when the table is empty. Migrations and seeding run at startup and are safe to run twice.
- [ ] Result you see. A test creates a conversation, appends a user message and an assistant message, and reads the history back in order. A second test seeds providers once, restarts the seed step, and finds exactly one row per config entry. A stored key decrypts back to the original value and never appears in a repository read that returns a summary.
- [ ] Verification. Unit. Repository tests against a temporary SQLite file, including a second migration run, a second seed run, and a key round trip. Live. Start the container with a fresh volume and confirm the tables exist with `sqlite3`. Perf. Time a history read of 200 messages with a script. Record the number. A read over 50 milliseconds fails the PR.

## PR-2. Provider adapters

- [ ] Depends on. PR-1 merged.
- [ ] Files. `src/lib/server/providers/types.ts`, `src/lib/server/providers/seed-config.ts`, `src/lib/server/providers/openai.ts`, `src/lib/server/providers/anthropic.ts`, `src/lib/server/providers/registry.ts`, `tests/providers/`, `tests/fixtures/`.
- [ ] One change. One `ChatProvider` interface with `listModels` and `streamChat`. Two adapters translate provider streams into `StreamEvent`. The registry builds adapters from enabled provider rows in the database, decrypts keys on load, and exposes a `reload` function that PR-5 calls after every provider edit. The seed config parser validates the mounted file and resolves key names from the environment. Seed data only. Runtime reads never use the file.
- [ ] Result you see. Both adapters consume a recorded stream fixture and emit the same `StreamEvent` sequence for the same reply text. Disabling a provider and calling `reload` removes it from the registry.
- [ ] Verification. Unit. Fixture tests for token streams, done events, usage, provider errors, and malformed JSON. A registry test covers enabled, disabled, and reloaded providers. Live. Point the registry at a local mock provider server and confirm `listModels` returns its models. Perf. Measure event loop overhead by streaming a 10,000 token fixture and confirm the process stays responsive. A blocked loop over 200 milliseconds fails the PR.

## PR-3. Chat run service

- [ ] Depends on. PR-2 merged.
- [ ] Files. `src/lib/server/chat/run.ts`, `src/routes/api/conversations/[id]/messages/+server.ts`, `src/routes/api/conversations/+server.ts`, `src/routes/api/models/+server.ts`, `tests/chat/`.
- [ ] One change. Accept a user message, create the user row and an assistant placeholder, stream provider events to the client, and persist the final state. `GET /api/models` lists models from enabled providers only. Client disconnect aborts the provider request and saves the partial reply with status `aborted`. A provider error saves status `error`.
- [ ] Result you see. `curl` against the endpoint streams tokens. Killing `curl` mid-stream leaves a partial assistant message in the database.
- [ ] Verification. Unit. Run state machine tests for done, aborted, and error paths. Live. Run the mock provider and abort mid-stream, then read the message from SQLite. Perf. Measure first token time against the mock provider. The target is under 200 milliseconds of server overhead, excluding provider time. Record both numbers in the PR body.

## PR-4. Chat UI

- [ ] Depends on. PR-3 merged. Review gated. Do not merge until you have used the chat for one session.
- [ ] Files. `src/routes/+page.svelte`, `src/lib/components/Sidebar.svelte`, `src/lib/components/ChatView.svelte`, `src/lib/components/Composer.svelte`, `src/lib/components/ModelPicker.svelte`, `src/lib/chat/markdown.ts`, `src/lib/chat/math.ts`, `src/lib/chat/stream.ts`, `src/app.css` KaTeX styles.
- [ ] One change. Sidebar with conversation list and new chat. Chat view renders history and streams tokens. Composer sends and shows a stop button while streaming. Model picker lists models from `GET /api/models`. Markdown renders with sanitization. Code blocks get a copy button. `math.ts` registers a `marked` extension that tokenizes `$...$` and `$$...$$` and renders them with KaTeX. An escaped `\$` stays a literal dollar sign. Invalid math renders as the raw source, never as an exception. During streaming the message re-renders on each token batch. The final render after `done` is authoritative.
- [ ] Result you see. Open the app, pick a model, send a message, watch the reply stream, stop it mid-way, and see the partial reply stay in place. Reload the page and the history is still there. A mock reply containing `$E = mc^2$` and `$$\int_0^1 x^2\,dx$$` shows rendered math, not raw TeX.
- [ ] Verification. Unit. Markdown tests for code fences, tables, and injected HTML that must be stripped. Math tests for inline math, display math, escaped dollars, and invalid TeX that falls back to raw source. Live. Drive the real UI against the mock provider with a scripted browser run. The script sends a message, asserts tokens appear, asserts rendered math appears, stops the stream, and asserts the partial text. Perf. Measure first token render time from request to first painted token against the mock provider. The target is under 300 milliseconds. Measure initial JS bundle size. The target is under 200 kilobytes gzip. Measure KaTeX render time for a 20 formula message. The target is under 100 milliseconds. Record all numbers in the PR body.

## PR-5. Provider settings UI

- [ ] Depends on. PR-4 merged.
- [ ] Files. `src/routes/settings/+page.svelte`, `src/lib/components/ProviderForm.svelte`, `src/lib/components/ProviderList.svelte`, `src/routes/api/providers/+server.ts`, `src/routes/api/providers/[id]/+server.ts`, `src/routes/api/providers/[id]/test/+server.ts`, `tests/providers/settings.test.ts`.
- [ ] One change. A settings page lists providers as summaries. The form creates and edits a provider with name, kind, base URL, enabled flag, and a write only API key field. An empty key field on edit keeps the stored key. A non empty field replaces it. Create, update, and delete reload the registry. `POST /api/providers/[id]/test` calls `listModels` on the stored provider and returns a `ProviderTestResult`. Responses never contain a key. Deleting a provider leaves existing conversations and messages untouched. Their model references stop resolving, and the UI shows the model as unavailable.
- [ ] Result you see. Add a provider for a local OpenAI-compatible server, press test, and see its models. Disable it and the model picker drops its models. Edit its base URL and test again without restarting the container.
- [ ] Verification. Unit. API tests for create, update with empty key, update with new key, disable, delete, and test success and failure. Assert no response body contains a key value. Live. Drive the settings page against the mock provider. Add, test, disable, and delete a provider through the UI. Perf. Measure test connection time against the mock provider. The target is under 500 milliseconds excluding provider time. Record the number in the PR body.

## PR-6. Deploy and docs

- [ ] Depends on. PR-5 merged.
- [ ] Files. `README.md`, `config/providers.example.json`, `scripts/backup.sh`, `docker-compose.yml` healthcheck, `docs/operations.md`.
- [ ] One change. A fresh checkout builds and runs with one command. The docs cover the seed config, the `PROVIDER_KEY_SECRET` variable, the settings UI, `tailscale serve`, and backup of the SQLite file. The backup script copies the database with SQLite backup. The copy contains encrypted keys only.
- [ ] Result you see. On a clean machine, set `PROVIDER_KEY_SECRET`, run `cp config/providers.example.json config/providers.json`, fill in keys, run `docker compose up -d`, then run `tailscale serve --bg http://127.0.0.1:3000`. The chat opens from another tailnet device. Providers appear from the seed. New providers can be added from the settings page.
- [ ] Verification. Unit. The example config passes the same validation as real config. Live. Build from a clean checkout and open the app from a second tailnet device. Perf. Measure cold start time from `docker compose up` to a `200` on the health endpoint. The target is under 10 seconds. Record the number in the PR body.

## Open questions that do not block PR-0

- System prompt editing. Store it on the conversation now. Add an edit control only if you need more than one prompt.
- Secret rotation. Changing `PROVIDER_KEY_SECRET` makes stored keys unreadable. Re-enter keys from the settings UI. Rotation tooling waits.
- Syntax highlighter. `highlight.js` wins for v1 on bundle size. Switch to Shiki only if rendering quality becomes a problem.
- Conversation titles. A new conversation takes its title from the first user message. The user can rename it or ask a model for a suggestion. Automatic titles from a model wait.

## What stays unproven until the PRs land

- Real provider quirks. OpenRouter headers, Anthropic-compatible proxies, and local server rate limits appear only in live checks.
- Tailscale Serve behavior on your host. PR-6 proves it once.
- Highlighting cost on very long code blocks. PR-4 measures it.
- Math rendering cost on messages with many formulas. PR-4 measures it. A provider that emits malformed TeX falls back to raw source, which is unproven against real models.
- SQLite write contention. One user and one browser tab is the assumption. A second tab streaming at the same time is untested.
