# Why
PR-4 shipped the chat UI on the PR-3 streaming API. PR-5 adds the provider
settings surface from `docs/plan.md` and `docs/design.md`: providers are
managed from the app instead of only from the seed config. No git remote is
configured, so this body is the PR record and nothing was pushed.

## What changed
- Server: `providers.getRuntime(id)` added (decryption factored into one
  `toRuntime` helper shared with `listRuntime`). New Zod boundary schema
  `providerInputSchema`. `GET`/`POST /api/providers`, `PUT`/`DELETE
  /api/providers/[id]`, and `POST /api/providers/[id]/test`. Every mutation
  reloads the chat registry. Responses return `ProviderSummary` only, never a
  key. The test endpoint builds the adapter from the stored row by kind, so it
  works on disabled providers, and returns HTTP 200 with
  `{ ok: false, message }` on failure.
- UI: `src/routes/settings/+page.svelte` owns the list, editing state, and
  fetch calls. `ProviderForm` is a glass card with labeled fields and a
  write-only key field (empty on edit keeps the stored key). `ProviderList`
  shows solid cards with an enabled toggle, Test, Edit, and Delete (with
  confirmation). The stale `eslint-disable` comments on the `/settings` links
  are gone; they now use `resolve("/settings")`.
- Tests: `tests/providers/settings.test.ts`, 10 tests against a mock provider.

## Scope
Provider settings only. No DB migration, no auth, no chat changes. Deleting a
provider leaves conversations and messages untouched; their model references
stop resolving through the existing registry check, and the chat UI already
shows no model for them.

## Tradeoffs
- Test failure is a `ProviderTestResult` with HTTP 200, not a 502. The UI
  renders `ok: false` the same way it renders a model list, and a failed
  connection is a result, not a server error. Only a missing provider is 404.
- Update is a full `ProviderInput` replace, the same shape as create. The
  toggle and edit flows send the whole summary back with `apiKey: ""`, which
  the repository already treats as keep-the-stored-key.
- The form does not clear after Add. It keeps the last values for a second
  entry; the `{#key}` remount resets it when editing or cancelling.

## Blast Radius
Additive API surface plus one new repository method. Existing `listRuntime`
behavior unchanged (still enabled-only, same order). Chat routes untouched.

## Verification
`pnpm check` 0 errors, `pnpm lint` clean, `pnpm test` 82/82, `pnpm build` ok.
Production build against a local mock provider: API create 201, test returns
both mock models, disable drops the provider from `/api/models`, test still
works while disabled, delete 204. Browser drive of `/settings`: add, test
shows the model list, disable, delete with confirmation. Test connection
2.2, 2.5, 13.0 ms over 3 curl runs (median 2.5 ms, loopback mock). See
`perf-notes.md`.
