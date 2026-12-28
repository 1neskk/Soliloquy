## Why
The goal was to have a model write the three prompt suggestions in the empty chat, without a slower page load. They were a fixed list. No git remote is configured, so this body is the PR record and nothing was pushed.

## What changed
- After a completed reply, `refreshSuggestions` asks the model that answered for three new prompts. It runs when a chat with that model's provider was created since the last attempt, so more replies in the same chat start nothing.
- A new `suggestions` table holds one row with the prompts and the time of the last attempt. `claim()` records the attempt before the call, so a model that always fails costs one call per new chat.
- `GET /api/suggestions` returns the stored set. The page loads it together with the models. The three fixed prompts show when no set is stored.
- `askModel` holds the one-off model call that `suggestTitle` and `refreshSuggestions` share.

## Scope
The model sees titles only, never messages. There is no setting to turn the feature off or to pick its model.

## Tradeoffs
- The model gets only titles of chats that were started with its own provider. Titles hold your words, so chats with a local model never go to a cloud provider this way.
- Deleting a chat removes the set, because a prompt may be based on that chat. The next completed reply can then start a new attempt without a new chat.
- One chat is enough to start an attempt. A first chat titled "hi" gives weak prompts, and they stay until the next new chat.
- A new chat can start an attempt while an older one still runs. Only the newer one is stored.
- The call sends no option to limit reasoning, because other servers may reject one. With Ollama's default context, `qwen3.5:9b` spent all of it on reasoning and gave no answer. The stored set stays in that case.

## Blast Radius
The migration adds one table on startup and changes no existing table. Each completed reply now also reads the chat list. On a server that takes one request at a time, a quick follow-up message in a new chat can wait for the call, up to its limit of 30 seconds. A model that needs longer never replaces the set.

## Verification
- `pnpm check` 0 errors, `pnpm lint` clean, `pnpm test` 137/137, `pnpm build` ok.
- Each new test failed when the behavior it covers was broken on purpose.
- Local server with `Qwen4-35B-A3B` and seven invented titles, before the instructions covered a list with one topic: 3 of 3 attempts stored a usable set, 1.5 to 2.5 seconds after the reply.
- Current instructions, sent directly to `qwen3.5:9b` with reasoning off: 4 of 4 replies had three different short prompts, for lists of one and two invented titles.
- Headless Chrome: a 100-character prompt wraps without clipping at 390 and 1280 wide. A click fills and focuses the composer. The pills do not change during a page load.
- No test covers the 20-title limit, the 100-character limit, or the timeout.
