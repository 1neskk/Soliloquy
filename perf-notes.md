# PR-4 perf notes

Measured 2026-12-27 against the production build (`node build`, adapter-node)
with a local mock OpenAI-compatible provider on 127.0.0.1:4781, seeded via
`PROVIDERS_CONFIG_PATH`, temp `DATABASE_PATH`, headless Chrome via CDP.

## First-token render

Send click to first assistant `.message-body` text appearing in the DOM.
3 runs: 179 ms, 172 ms, 186 ms. Median 179 ms. Plan target: <300 ms.

Limiters: the mock delays its first token by 150 ms server-side, so most of
the number is mock latency, not client cost. DOM polling interval was 20 ms,
so each measurement carries up to 20 ms of polling overhead.

## Initial JS bundle

Client JS under `.svelte-kit/output/client`, gzip level 9.

- All client JS files (14): 209.5 KiB gzip.
- Initial load (excluding the lazy `highlight.js/lib/common` chunk,
  57.7 KiB gzip, loaded via dynamic import on first code block): 151.8 KiB gzip.
  Plan target: <200 KB gzip.

## KaTeX rendering

`marked` + `mathExtension` rendering a message with 20 formulas (10 inline,
10 display). 5 runs, Node: 1.9, 2.2, 2.5, 3.0, 28.0 ms. Median 2.5 ms.
Plan target: <100 ms. The 28.0 ms outlier is the first (cold) run.

## Browser drive

10/10 checks passed: hydration, model picker, 3 full streams, KaTeX inline and
display rendering, stop mid-stream (Stopped label + partial text), reload
restores conversation list and messages.

# PR-5 perf notes

Measured 2026-12-27 against the production build (`node build`, adapter-node)
with a local mock OpenAI-compatible provider on 127.0.0.1:4781, temp
`DATABASE_PATH`, fresh `PROVIDER_KEY_SECRET`.

## Test connection

`POST /api/providers/[id]/test` via curl, 3 runs: 13.0 ms, 2.2 ms, 2.5 ms.
Median 2.5 ms. Plan target: <500 ms excluding provider time. The mock is on
loopback, so the number is mostly server overhead plus one local fetch; the
first run carries connection warmup.

## Browser drive

6/6 checks passed: settings page renders with empty list, add via the form,
Test shows both mock models inline, disable drops the provider from
`/api/models`, delete with confirmation leaves an empty list.

# PR-6 perf notes

Measured 2026-12-27 against the prebuilt Docker image (`node:22-alpine`
runtime, `docker compose -p llmchat-pr6-test up -d`) with
`config/providers.example.json` copied to `config/providers.json`, dummy
`OPENAI_API_KEY` / `ANTHROPIC_API_KEY`, and a generated
`PROVIDER_KEY_SECRET`. Poll loop every 100 ms from the start of `up` to the
first 200 on `/api/health`.

## Cold start

819 ms to first 200. `up` returned after 433 ms, so the server became
ready about 386 ms after the command returned. Plan target: <10 s.

Limiters: the image was prebuilt, so build time is excluded and the Docker
daemon was warm. The 100 ms poll interval adds up to 100 ms of measurement
overhead. The remaining time is Node startup, database setup, and seeding
three providers. A cold Docker daemon or a first `up` with a build would
be slower.
