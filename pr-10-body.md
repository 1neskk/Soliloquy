## Why
The goal was to let the chat answer from the user's own documents, and to let models call tools in the middle of a reply. The app could only send text to a model and show its text. No git remote is configured, so this body is the PR record and nothing was pushed.

## What changed
- A model can call tools during a reply. It gets the results and goes on, for at most eight rounds. Both provider kinds work.
- Settings has a Documents section. It takes PDF and UTF-8 text files up to 20 MB. SQLite stores the text for full-text search. The file is not kept.
- `search_documents` returns the six best passages. `read_document` returns a document in order. Models get them only when the user turned their provider on, and every provider starts off.
- A reply shows one line per call, such as `Searched documents for "pets lease"`. It opens to the text that the model got.
- A content security policy keeps pages from loading anything from other servers.

## Scope
Not included: web search, MCP, tools that change something, embeddings, text recognition for scans, documents for one chat, page numbers. `unpdf` is the only new dependency.

## Tradeoffs
- Search matches words, not meaning. The model has to guess the words of the document, and it can search again. Stemming is for English only. Languages without spaces between words are not searchable.
- A document can contain instructions that a model follows. The tools only read, and the policy blocks images and styles that would carry text away. A link in a reply still works if the user clicks it.
- The server reads a PDF in one go. A 1,000-page test PDF took about a second, and replies that were streaming paused for that time.
- Images from other sites in a reply no longer show.
- The permission covers tools and stored results. The text of earlier replies still goes to whichever provider the chat uses next, even if it quotes a document.
- If a server refuses a request that has tools, the reply starts again without them. The user does not see that.

## Blast Radius
Two migrations run on startup. They add a column to `messages`, a column to `providers`, and two tables. Every chat now goes through the tool loop. A provider without permission gets plain chat requests, as before. The policy applies to every page. A backup now contains document text in plain form. The Docker image sets `BODY_SIZE_LIMIT` to 25 MB for all routes.

## Verification
- `pnpm check` 0 errors, `pnpm lint` clean, `pnpm test` 257/257, `pnpm build` ok.
- 107 deliberate breaks of the new server and stream code each made a test fail.
- Headless Chrome with the built app and a mock model: calls while running, failed, stopped, and after a reload. An open call stays open while text streams. Uploads, drops, errors, toggles, and delete in settings.
- A hostile reply loaded nine remote files before the policy and none after it. Theme, KaTeX, code colors, WebGL, and glass work with it, also in `pnpm dev`.
- The PDF and document tests also pass on Node 22, which the Docker image uses. A database of the previous version upgrades and keeps its chats.
- Live run on Basalt with invented documents, `Qwen4-35B-A3B` and `Muse-Glimmer-1.5-30B`, each through both provider kinds: all 32 replies were right. That includes a question the lease does not answer, arithmetic that needs no search, and a document with a planted instruction, which both models refused.
- `read_document` ends with where to continue. Before, `Muse-Glimmer-1.5-30B` read parts again in 6 of 6 summaries, after it in 1 of 6. The median time went from 18.4 to 9.0 seconds.
- Headless Chrome with `Muse-Glimmer-1.5-30B`: an answer from a PDF that Chrome printed, a stop in the middle of a reply with calls, and the next question in the same chat.
- Docker image: it builds, reads a PDF, takes a 6 MB file, and refuses a 22 MB file with the message of the app.
- Not tested: OpenRouter, Firefox, Safari, a real screen reader.
