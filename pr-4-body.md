## Why
PR-3 shipped the streaming API; PR-4 puts the chat UI on it: sidebar, streaming
chat view, composer, model picker, markdown and KaTeX rendering, per docs/plan.md
and docs/design.md. No git remote is configured, so this body is the PR record
and nothing was pushed.

## What changed
- Server: `registry.all()` now carries provider names; `/api/models` returns
  `{ providerId, name, models }` groups.
- Theme: design tokens in `src/app.css` (light/dark, system fallback), glass
  chrome, Inter/JetBrains Mono, KaTeX CSS, inline theme script in `app.html`.
- Pure modules: `src/lib/chat/math.ts` (marked KaTeX extension), `markdown.ts`
  (marked + DOMPurify, `.codeblock` renderer), `stream.ts` (SSE reader),
  `types.ts`. Tests for all three.
- UI: `Sidebar`, `ChatView` (lazy highlight.js, caret, Stopped, retry),
  `Composer`, `ModelPicker`, `src/routes/+page.svelte` owning `ChatPhase`
  state, streaming, abort, auto-scroll. ESLint gained `typescript-eslint`.

## Scope
Chat UI only. `/settings` is a plain link (route lands in PR-5). No auth,
no persistence changes, no server API changes beyond the provider name.

## Tradeoffs
- KaTeX uses `throwOnError: true` with catch-to-raw-source fallback; with
  `false`, KaTeX 0.19 renders bad TeX silently, so the fallback would never fire.
- DOMPurify tests run under jsdom (it needs a real window); no DOMPurify in Node.
- Initial bundle includes KaTeX + marked statically; highlight.js is lazy.

## Blast Radius
Client only, plus one additive field (`name`) in `/api/models`. Existing API
tests updated accordingly. No DB migration.

## Verification
`pnpm check` 0 errors, `pnpm lint` clean, `pnpm test` 72/72, `pnpm build` ok.
Headless Chrome drive vs mock provider: 10/10 checks (streams, KaTeX, stop,
reload). First-token render 172/179/186 ms (3 runs, median 179 ms, mock delays
first token 150 ms). Initial JS 151.8 KiB gzip (209.5 incl. lazy highlight.js).
KaTeX 20 formulas: median 2.5 ms of 5 runs. See `perf-notes.md`.
