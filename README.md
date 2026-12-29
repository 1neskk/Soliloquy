# Soliloquy

(/səˈlɪl.ə.kwi, soʊˈlɪl.oʊ-/, from Latin solus 'alone' and loqui 'to speak')

A simple personal chat interface for one user (me). It streams replies, keeps conversation history in SQLite, and talks to local and cloud model providers through one provider abstraction. It runs in Docker and serves only through the tailnet. There is no app auth. The tailnet is the only gate.

## Showcase
<img width="1919" height="1080" alt="image" src="https://github.com/user-attachments/assets/1acdbafa-fc8d-4574-90f3-36927a6f1ba6" />

<img width="1919" height="1080" alt="image" src="https://github.com/user-attachments/assets/f81ac0db-da04-426d-9781-36a1fc87c014" />

<img width="1919" height="1078" alt="image" src="https://github.com/user-attachments/assets/1ef30792-5aad-4e07-85aa-bf69b519b2fe" />

<img width="1919" height="1078" alt="image" src="https://github.com/user-attachments/assets/57682079-057f-442c-a756-d7d78da01c06" />


## Quickstart

Generate the encryption secret.

```sh
openssl rand -base64 32
```

Copy the example seed config and edit it for your providers.

```sh
cp config/providers.example.json config/providers.json
```

Create `.env` in the checkout root. Put the generated secret and the key variables your seed config references in it.

```sh
PROVIDER_KEY_SECRET=<generated value>
OPENAI_API_KEY=<key>
ANTHROPIC_API_KEY=<key>
```

Build and start the app.

```sh
docker compose up -d
```

Expose it on the tailnet.

```sh
tailscale serve --bg http://127.0.0.1:3000
```

Open the app from another tailnet device. The seed config fills the provider list on first startup. Add or change providers from the settings page after that.

## Settings

The settings page at `/settings` lists providers. Add, edit, disable, and test providers there. The API key field is write only. Leave it empty on edit to keep the stored key. Responses never contain a key. See `docs/operations.md`.

Add PDF and text files under Documents on the same page, and choose which providers may search them. Their models can then answer from your documents.

## Web search

Turn on Web in the composer, and the model can search the web and open the pages it finds. Compose starts a private SearXNG server for this. It needs no account and no key. A reply uses the web or your documents, never both. See `docs/operations.md`.

## Backup

Back up the SQLite database with `scripts/backup.sh`. It writes a timestamped copy with SQLite backup. Run it on the host or inside the container with `docker compose exec app ./scripts/backup.sh`. See `docs/operations.md` for the restore procedure.

## Development

```sh
pnpm install
pnpm dev
pnpm check
pnpm lint
pnpm test
pnpm build
```

## Docs

- `docs/operations.md` covers seed config, `PROVIDER_KEY_SECRET`, the settings UI, documents, web search, `tailscale serve`, healthchecks, and backup and restore.
- `docs/plan.md` is the build plan and the PR breakdown.
- `docs/design.md` owns the visual direction.
