## Why
The goal was to "overhaul the UI add heavy glassmorphism for the appropriate elements (liquid glass-like)". The old panels were flat, faint frost. No git remote is configured, so this body is the PR record and nothing was pushed.

## What changed
- Glass: one `.glass` recipe with a bright rim, a frosted center, and a deep shadow. In Chromium an SVG filter also bends the backdrop at the edges.
- Backdrop: still, gray sheets of light behind the app, so the glass has something to bend.
- Chat: the header controls and the composer float, and messages scroll under them. The reading column stays solid. The composer now shows a focus ring.
- Drawer: a floating panel. Delete, focus, and close behave as before.
- Settings: glass form with recessed inputs, glass back link, solid provider cards.
- `docs/design.md` describes the tokens, the lens, and browser support.

## Scope
Styles and layout only. No server code, no new dependencies, no color.

## Tradeoffs
- Refraction is on only when the user agent contains `Chrome/`. CSS cannot detect support for it. Other browsers get a plain blur with a stronger fill.
- The lens limits backdrop tone to keep labels legible, so glass over a dark image looks lighter than the image.
- `docs/mockups/chat-ui.html` still shows the old look.

## Blast Radius
Every screen changes. The light canvas is darker (`#EDEDED`) so highlights show. The scroller now fills the window and its bottom padding follows the composer height, so scroll position is the part most likely to regress.

## Verification
- `pnpm check` 0 errors, `pnpm lint` clean, `pnpm test` 87/87, `pnpm build` ok.
- Production build in headless Chrome, light and dark, 1280 and 390 wide: no horizontal overflow, the last message clears the composer, a stream stays pinned, and scrolling up during a stream holds. The PR-7 deletion script passed 10/10.
- Contrast of text on glass, from rendered pixels over solid colors, stripes, and app text: lowest 4.59:1 with the lens, 4.72:1 with the plain blur.
- Scrolling at 1280x800, 2x, RTX 5060 Ti: 495 or 496 frames in 3 s over 5 runs, against 496 for the old UI.
- Firefox takes the plain path with the right layout, but its headless captures omit the blur. Safari and phones were not tested.
