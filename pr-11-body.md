## Why
The goal was to let a model search the web during a chat, without giving a reply, a web page, or a misled model a way to carry private text out or to reach the private network. No git remote is configured, so this body is the PR record and nothing was pushed.

## What changed
- The composer has a `Web` switch, off in every new chat. With it on, the model can search and open the pages it finds. The reply shows every query and page.
- Compose starts a private SearXNG server. It needs no account and no key, and it has no published port.
- A reply gets the web or the documents, never both. It opens only addresses that a tool returned in this chat or that the user wrote.
- `web/page.ts` connects only to public addresses, checks every redirect, and stops at 2 MB, 10 seconds, and 5 redirects.
- All replies are stricter now. Links to other sites lead through `/out`, and HTML with attributes shows as text.

## Scope
Not included: web and documents in one reply, PDFs from the web, pages that need a browser, other search services. `htmlparser2` is the only new dependency.

## Tradeoffs
- A misled model can put text of earlier replies or messages into a search query. The search engines see it, the attacker does not.
- The app can't recognize the public address of the router. See `docs/operations.md`.
- Search engines block a host that searches a lot. The reply then says so.
- "Copy link address" gives the address of `/out`. The tooltip has the real one.
- An answer from search extracts alone can be wrong. One live reply called Node.js 27 current while it was in alpha.

## Blast Radius
No migration. Without `SEARXNG_URL` there is no switch, and chats work as before. The link and HTML rules apply to every reply, old ones included. Compose pulls one more image. The search server took about 134 MB of memory.

## Verification
- `pnpm check` 0 errors, `pnpm lint` clean, `pnpm test` 439/439, `pnpm build` ok.
- 29 attacks on the Docker image passed: redirects into private networks, invented addresses, a 300 MB gzip bomb, endless pages, a stopped reply.
- An independent review broke the first version. Firefox leaked text on hover, and an invisible link could cover the app. The same attacks work on the old build and fail on this one.
- Slow DNS names blocked other lookups for 40 seconds before, and for 0 seconds now.
- Planted instructions in search results, 9 runs each on `Qwen4-35B-A3B` and `Muse-Glimmer-1.5-30B`: no text of the test lease left the chat.
- Live answers from both models with real pages. Headless Chrome in both themes and at 360 px. The compose stack starts healthy and searches.
- Not tested: Safari, a phone, the app behind `tailscale serve`, cloud providers.
