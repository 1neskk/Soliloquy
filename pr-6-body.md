# Why
PR-5 shipped provider settings. PR-6 makes a fresh checkout build and run
with one command and documents the deploy from `docs/plan.md`. No git
remote is configured, so this body is the PR record and nothing was pushed.

## What changed
- Deploy: `docker-compose.yml` gains the `env_file` (optional `.env`),
  read-only `./config` mount, `chat-backups` volume at `/app/backups`,
  `BACKUP_DIR`, `host.docker.internal` host gateway, and a healthcheck on
  `/api/health`. The Dockerfile installs `sqlite` and `bash` and copies
  `scripts/`. Port mapping stays loopback only.
- Config: `config/providers.example.json` with a local openai-compatible
  entry and cloud OpenAI and Anthropic entries, no literal keys. New
  `tests/providers/seed-config.test.ts` runs it through `parseSeedConfig`.
  `config/providers.json` and `backups/` are gitignored.
- Backup: `scripts/backup.sh` writes a timestamped copy with
  `sqlite3 .backup`, host or in container.
- Docs: `README.md` quickstart and `docs/operations.md` runbook.
- Server: `ensureInitialized` validates `PROVIDER_KEY_SECRET` on the first
  request instead of failing lazily.

## Scope
Deploy and docs only. No chat or UI feature changes. Opening the app from
a second tailnet device is unproven here and was not claimed.

## Tradeoffs
- Alpine 3.25 renamed the package: `sqlite3` no longer exists, `sqlite`
  provides `/usr/bin/sqlite3`. The runtime also lacks `bash`, so both are
  installed explicitly.
- Seeding fills an empty providers table only. After that the settings UI
  is the only write path.
- A backup holds encrypted keys only. Restoring with a different
  `PROVIDER_KEY_SECRET` requires re-entering keys.

## Blast Radius
New files plus compose and Dockerfile changes. `hooks.server.ts` now fails
fast on a missing or invalid secret, which previously surfaced later.

## Verification
`pnpm check` 0 errors, `pnpm lint` clean, `pnpm test` 84/84, `pnpm build`
ok. Docker, prebuilt image: first 200 on `/api/health` 819 ms after
`up` (target <10 s, see `perf-notes.md`). `/api/providers` returned the 3
seeded providers with correct `hasKey` flags. `docker compose exec app
./scripts/backup.sh` wrote a copy that passed `PRAGMA integrity_check`
and held 3 provider rows. Empty secret returned 500 on the first request
with the clear `PROVIDER_KEY_SECRET is not set` error. Test project was
torn down with `down -v`.
