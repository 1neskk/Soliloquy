# Operations

This file covers running the app. `docs/plan.md` owns behavior and data shapes. `docs/design.md` owns how it looks.

## Seed config

The seed config is a JSON file mounted at `/app/config/providers.json`. Copy `config/providers.example.json` to `config/providers.json` and edit it. The example is committed. The copy is not. `config/providers.json` is in `.gitignore`.

The file is either an array of entries or an object with a `providers` array. Both forms parse the same.

Each entry has these fields.

- `name`. Display name. Required.
- `kind`. Either `openai-compatible` or `anthropic-compatible`. Required.
- `baseUrl`. Provider base URL. Required. Use `http://host.docker.internal:<port>/v1` for a local OpenAI-compatible server on the host. Compose maps `host.docker.internal` to the host gateway.
- `enabled`. Defaults to `true`.
- `apiKeyEnv`. Name of an environment variable that holds the key. Omit it for a provider with no key, such as a local server. Never put a literal key in the file.

Seeding runs on startup only when the providers table is empty. On a normal install that means the first startup. After seeding, the seed config does nothing while providers exist. Edit providers in the settings UI instead. Seeding is safe to run twice because it checks for existing rows first.

## PROVIDER_KEY_SECRET

`PROVIDER_KEY_SECRET` encrypts provider keys at rest with AES-256-GCM. It must be a base64-encoded 32-byte value.

Generate one with `openssl rand -base64 32`. Put it in `.env` in the checkout root. Compose loads `.env` into the container. Keep the file out of git. It is covered by `.env*` in `.gitignore`.

The server fails the first request with a clear error when the variable is missing, not valid base64, or does not decode to exactly 32 bytes. It does not fail lazily on first key use.

Rotation. Changing `PROVIDER_KEY_SECRET` makes stored keys unreadable. There is no rotation tooling. Re-enter the keys from the settings UI after changing the secret.

## .env handling

Compose reads `.env` for variable substitution and loads it into the container with `env_file`. The `env_file` entry is optional, so `docker compose up -d` still works without one. Put `PROVIDER_KEY_SECRET` and every `apiKeyEnv` name in it. Host environment variables take precedence over the file for the compose `environment` entries.

## Settings UI

After seeding, the settings UI at `/settings` is the only write path for providers. Add, edit, disable, test, and delete providers there. Changes take effect without restarting the container. The key field is write only. Leave it empty on edit to keep the stored key. Responses never contain a key.

## Documents

Add documents on the same page. A document is a PDF with text in it, or any UTF-8 text file. The limit is 20 MB per file. A scanned PDF has no text and is refused.

No provider can search the documents until you turn it on under "Who can search them". The passages that its models find are sent to that provider.

`adapter-node` refuses any request body over `BODY_SIZE_LIMIT`, which is 512 KB by default. The image sets it to 25 MB, so a file that is too large gets the app's own message. Set `BODY_SIZE_LIMIT=25M` yourself if you run `build/index.js` without the image.

## Web search

Compose starts a second container, `search`, with SearXNG. Only the app can reach it. It has no published port, no volume to write to, and no account or key. The first `docker compose up -d` after an update downloads its image.

The queries go to Google, DuckDuckGo, Yahoo, and Mojeek, from the address of your host. `config/searxng/settings.yml` has the list. Run `docker compose restart search` after a change. The pages that a model opens are requested by the app itself, also from the address of your host.

Set `TZ` in `.env`, for example `TZ=Europe/Berlin`. The app tells the model the date with each search, and a container runs in UTC without it.

To turn web search off, put `SEARXNG_URL=` in `.env` and run `docker compose up -d`. The switch disappears from the composer, and the server refuses a message that asks for the web. The `search` container still runs. Stop it with `docker compose stop search`.

To use a SearXNG server that you already have, set `SEARXNG_URL` to its address. Its `settings.yml` needs `json` under `search.formats`. Use the final address, because the app treats a redirect as an error. SearXNG answers some queries with a redirect to another site, and that would carry the query there.

For `pnpm dev`, start a SearXNG server on the host and put `SEARXNG_URL=http://127.0.0.1:8888` in `.env`. Compose reads the same file, so remove the line before you start the containers from this checkout.

```sh
docker run --rm -p 127.0.0.1:8888:8080 -v "$PWD/config/searxng:/etc/searxng:ro" searxng/searxng:2026.12.26-34c191342
```

What the app does not open.

- An address that is not from a search in the same chat and that you did not write.
- Any address that is not public, such as the LAN, the tailnet, and the host. This applies to every redirect too.
- PDFs, and pages that need a browser to show text.

The app can't recognize the public address of your router. A hostile page can send the app there with a redirect, and the router sees a request from inside your LAN. The request is a plain GET with no login and no text of the chat, but the page behind it reaches the model. Make sure that your router asks for a login on that address too. In a container, the same is true for public IPv6 addresses in your LAN, because a container sees only its own network.

## tailscale serve

The app binds to `127.0.0.1:3000` only. Nothing listens on the LAN.

Run `tailscale serve --bg http://127.0.0.1:3000` on the host. The app then opens from other tailnet devices through the host's tailnet address. There is no app auth. Anyone on the tailnet can use it.

## Healthcheck

Compose healthchecks `http://127.0.0.1:3000/api/health` from inside the container with `node fetch`. Interval 10 seconds, timeout 5 seconds, 3 retries, 10 second start period. `docker compose ps` shows the container as `healthy` when the endpoint returns 200.

## Backup

Back up the database with `scripts/backup.sh`. It uses `sqlite3 .backup`, which is safe while the app runs in WAL mode. It writes `chat-YYYYMMDD-HHMMSS.db` to `BACKUP_DIR` and prints the path.

`DATABASE_PATH` defaults to `./data/chat.db`. `BACKUP_DIR` defaults to `./backups`. Compose sets `DATABASE_PATH` to `/app/data/chat.db` and `BACKUP_DIR` to `/app/backups`, a named volume.

On the host, `sqlite3` must be installed.

```sh
./scripts/backup.sh
```

Inside the container, `sqlite3` is installed in the image.

```sh
docker compose exec app ./scripts/backup.sh
```

The keys in the backup are encrypted. The chats and the text of all documents are not, so keep the backup as safe as the documents. SQLite leaves deleted text in the database file until it needs the space, so a backup can contain deleted chats and documents too.

Restore the backup with the same `PROVIDER_KEY_SECRET` that encrypted the keys, or re-enter the keys from the settings UI.

## Restore

Stop the app first. `docker compose down` keeps the data and backup volumes.

Find the data volume name with `docker volume ls`. It is `<project>_chat-data`. Copy the backup over the database file inside that volume with a one-off container, for example.

```sh
docker run --rm -v <project>_chat-data:/app/data -v "$PWD/backups:/backups:ro" alpine cp /backups/chat-YYYYMMDD-HHMMSS.db /app/data/chat.db
```

Start the app again with `docker compose up -d`. Check `docker compose ps` for `healthy` and open the app. Verify the provider list in the settings UI.

## Troubleshooting

`These search engines did not answer` in a reply means that the engines block your host for now. They do that after many searches in a short time. Wait some minutes. If it stays, add another engine to `keep_only` in `config/searxng/settings.yml`. `docker compose logs search` names the reason per engine.

A missing `apiKeyEnv` variable fails startup with an error that names the variable and the provider. Set the variable in `.env` and restart. The same applies to `PROVIDER_KEY_SECRET`. The error says whether it is not set, not valid base64, or the wrong length.

A provider that was in the seed config but is missing from the list was seeded once already. The seed config only fills an empty providers table. Add the provider from the settings UI.
