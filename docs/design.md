# Design

Visual direction for the chat interface. `docs/plan.md` owns behavior and data shapes. This file owns how it looks. Change a decision here and the implementation follows.

Visual reference: `docs/mockups/chat-ui.html`. Open it in a browser. It shows both themes, the drawer, the empty state, and a streaming demo. The dashed "Preview" pill at the bottom right is mockup-only, not part of the design. Math in the mockup is styled text, not KaTeX. The mockup predates the liquid glass decision below, so use it for structure, not for how glass looks.

## Decisions, 2026-12-27

- Vibe. Clean and minimal. Claude and ChatGPT in spirit: neutral, calm, built for reading long answers.
- Theme. Light and dark, both designed, with a manual toggle. First visit follows the system preference. The choice persists in local storage.
- Messages. Full width and plain. No bubbles. Roles are told by a small label above each message.
- Sidebar. Overlay drawer. Hidden by default, opens over a scrim.
- Accent. Monochrome only. One gray scale, two themes. Emphasis comes from weight and lightness, never hue.
- Type. Inter for interface and message text. JetBrains Mono for code. Both self hosted.
- Composer. A floating glass card, centered on the reading column, docked above the bottom edge.
- Density. Comfortable. A 720px reading column, 16px message text, generous line height.
- Glassmorphism. Chrome only. The composer, the drawer, menus, and the header are glass. The chat column is never glass.

## Decisions, 2026-12-28

- Liquid glass. The faint frosted panels are replaced by one heavy glass material: a bright rim, bent light at the edges, a frosted center, and a deep shadow.
- Floating chrome. The header controls and the composer float over the conversation. Messages scroll under them, because glass needs something behind it.
- Ambient backdrop. One slow arc of gray light sits behind every page, drawn by a shader. It gives the glass something to bend. It replaces still sheets of light and the solid chat column. See [Backdrop](#backdrop).
- Refraction in Chromium only. Other browsers get a plain blur. See [Browser support](#browser-support).
- Code is colored. Syntax highlighting is the one exception to monochrome. The interface stays gray.
- Full-width header. One glass bar spans the window and replaces the separate header pills.
- Drawer on hover. Pointing at the menu button shows the drawer. A click, a tap, or the keyboard still opens it as a dialog.
- Liquid motion. Glass moves like the thick liquid it looks like. Springs replace the short slides and fades. See [Motion](#motion).
- Focus is light. When the composer has the focus, its whole edge lights up. This replaces the hard ring around the card.

## Principles

- Reading first. The chat column is a quiet surface. The arc behind it is dim and slow, and nothing else moves, blurs, or competes with the text. Code and math need contrast, and glass over streaming text smears while tokens arrive.
- Glass is chrome, not content. Controls and panels are glass. Code and provider cards are solid, also inside the model menu. Messages and math sit on the page. Content may pass under glass, but it is never made of glass.
- No glass inside glass. A panel's own backdrop filter hides the page from any filter nested in it, so the inner one looks flat. Controls inside a panel use a plain translucent fill.
- Monochrome discipline. One scale, two themes. The inverted button (dark on light, light on dark) is the only strong emphasis. If a screen needs color to communicate, the design is wrong, not the palette. Syntax highlighting is the only exception.
- Liquid chrome, still text. Panels and controls pour, flow, and give, and settle in about half a second. Messages do not animate in. Reading stability beats flair.

## Tokens

Define these in `src/app.css` as Tailwind v4 `@theme` values driven by CSS variables. Light values on `:root`, dark values under `[data-theme="dark"]`. An inline script in `app.html` sets the theme before first paint so there is no flash.

### Color

| Token | Light | Dark |
| --- | --- | --- |
| `--bg` | `#EDEDED` | `#0A0A0A` |
| `--surface` | `#FFFFFF` | `#171717` |
| `--surface-2` (code) | `#F7F7F7` | `#121212` |
| `--text-1` | `#171717` | `#FAFAFA` |
| `--text-2` | `#525252` | `#A3A3A3` |
| `--text-3` | `#656565` | `#8A8A8A` |
| `--hairline` | `#D9D9D9` | `#262626` |
| `--invert-bg` | `#171717` | `#FAFAFA` |
| `--invert-fg` | `#FAFAFA` | `#0A0A0A` |
| `--scrim` | `rgba(0, 0, 0, 0.12)` | `rgba(0, 0, 0, 0.4)` |
| `--ambient-filter` | `invert(1)` | `none` |
| `--ambient-opacity` | `0.3` | `0.8` |

All secondary text meets WCAG AA on its background in both themes. The light canvas is gray, not near-white, so that white highlights show on it.

### Type

- Sans. Inter, weights 400, 500, 600. Load through `@fontsource/inter` so nothing comes from a third party CDN.
- Mono. JetBrains Mono, weights 400, 500, through `@fontsource/jetbrains-mono`.
- Message body. 16px, line height 1.65.
- Interface. 14px, line height 1.5.
- Meta and labels. 13px. Micro text (hints, timestamps). 12px.
- Empty state greeting. 30px, weight 600, letter spacing -0.02em.

### Shape and space

- Radius. Composer, drawer, confirm dialog, and settings form 28px. Model menu 24px. Cards in settings 20px. Rows, inputs, and buttons inside a panel 14px. Code blocks 12px. Pills full round.
- Reading column. Max width 720px, centered, 24px side padding on desktop, 16px on mobile.
- Message rhythm. 28px between messages. Role label sits 6px above its message.
- Header. 52px high, 12px from the top and sides of the window.
- Composer. 8px from the sides of the 720px column, so it is slightly wider than the text. It sits 20px from the bottom edge.
- Drawer. 312px wide, 85vw max. It floats 8px below the header and 12px from the left and bottom edges.

### Glass

One class, `.glass` in `src/app.css`, holds the whole recipe. Components add only a radius and padding. To change how glass looks, change a token.

| Token | Light | Dark | Role |
| --- | --- | --- | --- |
| `--glass` | `rgba(255, 255, 255, 0.62)` | `rgba(24, 24, 24, 0.78)` | Fill over a plain blur |
| `--glass-clear` | `rgba(255, 255, 255, 0.14)` | `rgba(56, 56, 56, 0.28)` | Fill over the lens |
| `--glass-border` | `rgba(0, 0, 0, 0.14)` | `rgba(0, 0, 0, 0.6)` | Outer edge |
| `--glass-rim` | `#FFFFFF` | `rgba(255, 255, 255, 0.7)` | Bright highlight on the edge |
| `--glass-sheen` | `rgba(255, 255, 255, 0.3)` | `rgba(255, 255, 255, 0.1)` | Soft light across the face |
| `--glass-shade` | `rgba(0, 0, 0, 0.2)` | `rgba(0, 0, 0, 0.5)` | Inner shade and near shadow |
| `--glass-cast` | `rgba(0, 0, 0, 0.16)` | `rgba(0, 0, 0, 0.5)` | Far shadow |
| `--glass-text` | `#333333` | `#E0E0E0` | Secondary text on glass |
| `--glass-lens` | `url(#liquid)` | `invert(1) url(#liquid) invert(1)` | Backdrop filter in Chromium |
| `--glass-bevel` | `rgba(0, 0, 0, 0.16)` | `rgba(255, 255, 255, 0.55)` | Light in the edge, near the pointer or on focus |
| `--glass-bloom` | `rgba(0, 0, 0, 0.2)` | `rgba(255, 255, 255, 0.16)` | Light around a panel in focus |
| `--glass-wave` | `rgba(255, 255, 255, 0.75)` | `rgba(255, 255, 255, 0.2)` | Wave across the face |
| `--glass-glint` | `#FFFFFF` | `#FFFFFF` | Wave on the rim, and the glow of a press |

White glass has no room for more white, so on the light theme the bevel and the bloom are shade.

Inside a panel, `.glass` points `--text-2` and `--text-3` at `--glass-text`, and turns `--surface-2` and `--hairline` into translucent tints of `--text-1`. A control that uses the normal tokens is legible on glass with no extra styles.

The lens is the SVG filter `#liquid` in `src/routes/+layout.svelte`. One filter serves every panel, whatever its size:

1. It blurs the panel's box and reads the slope of the result as the direction of the nearest edge.
2. It bends the backdrop along that direction in a narrow, clear rim.
3. It frosts the center.
4. It limits the tone. Black lifts to 0.7 and near-white stays put, so dark text stays legible over any content. The dark theme inverts the backdrop before and after the lens to get the opposite limit.

Do not add an `feImage` to the lens. Chromium redraws it for each panel on each frame. A version with one scrolled at 76 to 107 frames per second on a display where the current lens holds 165.

### Backdrop

`src/lib/components/Background.svelte` draws `background.glsl` on a fixed canvas behind the page. The shader returns white, with the light level as alpha. On the dark theme that adds light to `--bg`. The light theme inverts it, so the same arc adds shade. The base is always `--bg`, so the arc has no edge of its own.

| | Empty screen | Conversation and settings |
| --- | --- | --- |
| Light at the sides | 100% | 42% |
| Light behind the 720px column | 60% | 13% |
| One trip of the highlight | About 6 seconds | About 25 seconds |
| Frame rate | Display rate | About 30 per second |

The change between the two takes about a second. The light behind the column fades back in over 380px on each side, so the arc runs through the column without a cut.

The frame rate is lower behind text because each frame also redraws the glass, and local models may need the same GPU. Without WebGL the page is plain `--bg`.

### Browser support

| Browser | Result |
| --- | --- |
| Chrome, Edge, and other Chromium browsers | Edge refraction. A script in `src/app.html` sets `data-refract` on `<html>`. |
| Firefox, Safari | `blur(18px) saturate(1.8)` with the stronger `--glass` fill. Same rim, sheen, and shadow. |
| No `backdrop-filter` | Solid `--surface`. |
| `prefers-reduced-transparency` or forced colors | Solid `--surface`, no filter. |

The script checks the user agent because `CSS.supports` cannot tell whether a browser paints an SVG filter in `backdrop-filter`.

Motion needs newer CSS than the glass. Without a feature, the app works the same and moves less. Without `anchor-scope`, the droplet is a plain hover fill. Without `interpolate-size`, which Firefox 162 lacks, a provider card changes its height at once. Without `overlay`, which Firefox 162 also lacks, the scrim of the confirm dialog leaves at once. The panel still pours back.

## Layout

### Header

One floating glass bar across the window. The menu button and the model picker are on the left. The theme toggle and the settings link are on the right. The controls have no glass of their own. A translucent droplet marks the one under the pointer.

The glass is an empty element behind the controls, not their parent. The model menu is glass too, and it would look flat inside a glass parent. Scrolling and clicks pass through the empty part of the bar to the conversation.

### Chat column

The column has no background of its own. The backdrop dims behind it. It scrolls under the header and the composer. Its bottom padding follows the height of the composer, so the last message always clears it.

Messages stack vertically in the reading column. User messages and assistant messages are the same width. A small role label above each message names the sender: `You`, or the model name for assistant replies. No avatars. Message actions (copy) appear on hover at the end of a message, in `--text-3`, never in color.

A finished reply ends with one 12px line in `--text-3`, such as `KV cache 3.98K / 262K · 184 t/s · 21.5 s`. Every finished reply shows its generation speed and the time it took, thinking included. Only the last completed reply shows the KV cache, because its reading is how full the cache is now. A figure that the provider does not report is left out. A stopped or failed reply has no line.

### Composer

A glass card holding a growing textarea. Enter sends, Shift+Enter adds a line. The send button is a round inverted button, disabled when the field is empty. While streaming it becomes a stop button. At the bottom of the card, a 12px hint: `Enter to send · Shift+Enter for a new line`. When the textarea has the focus, the edge of the whole card is lit. The light enters as a wave from the point of the click, or from the start of the text when the keyboard moved the focus. Sending starts a wave from the send button. The card grows to eight rows, then scrolls internally.

When the server has web search, a `Web` pill with a globe sits left of the hint. Off, it has a hairline border. On, it has a filled background and a `--text-1` border, and the hint reads `Searches leave this server. Documents are off.` The switch keeps its state for the next message in the same chat. It is off in a new chat and in a chat loaded from the history.

### Drawer

A floating glass panel below the header. It pours out of the menu button and back into it. The button stays visible, so the pointer that opened the drawer never lands on one of its buttons.

The drawer has three modes:

| Mode | How it starts | Behavior |
| --- | --- | --- |
| `closed` | Default | Hidden and inert. |
| `peek` | The pointer enters the menu button. One that already rests there when the drawer closes does not count. | No scrim. Focus stays where it was, so you can keep typing. Closes 250ms after the pointer leaves the button and the drawer. |
| `open` | Click, tap, or keyboard on the menu button. Also a rename or a delete during `peek`. | A dialog with a light scrim and trapped focus. Closes on scrim click, Escape, or selecting a conversation. Focus returns to the menu button. |

Top: a New chat button (inverted). Below: the conversation list, title on one line, relative time under it. The time reads `Generating…` while a reply is in progress. The active conversation is marked with a filled row, not color. Each row has a rename and a delete button that are always visible. Delete opens the confirm dialog and keeps the drawer open. Footer: a settings link.

Rename turns the title into a text field in the same row. Enter or the check button saves. Escape cancels the rename and leaves the drawer open. The sparkle button asks the model selected in the header for a title and puts it in the field. Nothing is saved until the user saves.

### Empty state

Centered in the column: the greeting `What can I help with?` in display type, then three suggestion prompts as glass pills. The composer stays docked at the bottom, as it is in a conversation. Clicking one fills the composer and focuses it.

A model writes the prompts from the titles of recent chats. The page shows the stored set and never waits for a model.

- When. After a completed reply, the model that answered writes a new set if a chat with its provider was created since the last attempt. More replies in the same chat start nothing. A failed attempt keeps the stored set, and the next new chat starts another one.
- Which titles. The model gets up to 20 titles, newest first. It gets only titles of chats that were started with its provider. With no such chat, nothing is sent.
- Deletion. Deleting a chat removes the set, because a prompt may be based on that chat. The next completed reply can start a new set.
- Fallback. Three fixed prompts show when no set is stored.

### Settings page

Same tokens and dimmed backdrop, no drawer. A page heading, then provider rows as solid cards: name, kind, base URL, enabled toggle, test and edit actions. The form is a glass card with labeled fields. Its inputs are recessed wells. The back link is a glass pill. Delete stays monochrome and opens the confirm dialog.

Documents follow under a second heading, in two solid cards.

- The first card has one line about what can be added, an inverted `Add files` button, and one row per document: name, size, parts, date, and a delete button. Files can also be dropped on it. Its edge turns `--text-1` while a file is over it.
- An upload is a row at the top of the same card. It reads `Waiting…`, then `Uploading 42%`, then `Reading…`. A refused file stays there with the reason until it is dismissed.
- The second card, `Who can search them`, has one checkbox per enabled provider and one sentence that says what is sent to it.
- A notice with a `--text-1` border sits between the cards while documents exist and no provider may search them.

### Responsive

Below 640px the column padding drops to 16px and the composer spans the width minus 8px margins. The drawer takes 85vw. The header keeps all four controls. Nothing requires two fingers or a hover.

## Components

- Model picker. A button in the header showing the current model name and a chevron. Opens a glass menu with a search field and one solid card per enabled provider. The provider name heads its card above a hairline and stays in view while its models scroll. The current model has a check mark.
- Model search. Matches every typed word, in any order, against the provider name and the model name. Providers without a match disappear. The field has the focus when the menu opens, except on touch screens, where the keyboard would cover the list. Arrow keys move, Enter selects, Escape closes.
- Confirm dialog. A glass panel in the center of the window, over a scrim that also dims the drawer. A title, one sentence that names what is lost, then Cancel and an inverted button for the action. Cancel has the focus, so a stray Enter is harmless. Escape or a click outside also cancels. The focus returns to the button that opened it.
- Theme toggle. A sun or moon icon in the header, next to settings. One click flips the theme and persists the choice.
- Code block. Solid `--surface-2` background, hairline border, 12px radius. Header row with the language label and a copy button. Highlighting uses GitHub's current light and dark palettes, set in `src/app.css`. The `github` theme that ships with highlight.js has older light colors, and four of them miss WCAG AA on `--surface-2`.
- Tool call. One 13px line in `--text-2` where the call happened, such as `Searched documents for "pets lease"`. While it runs it reads `Searching documents for "pets lease"…`. A call that did not finish reads `Searching documents for "pets lease" failed` or `… stopped`. Calls with no text between them are one group. A finished call opens to its result in a `--surface-2` box, at most 240px high. The result is plain text, never HTML or markdown.
- Web call. The same line, such as `Searched the web for "node lts"` or `Read nodejs.org/en/about`. In its result, the addresses of the sources are links. They open in a new tab, like every link to another site. The tooltip of such a link is its full address, because the link itself leads to `/out`.
- Math. KaTeX output sits on the canvas, not in a box. Display math gets its own block with vertical breathing room.
- Streaming. A thin caret at the end of the growing message. It breathes, it does not blink. While waiting for the first token, a small `Thinking…` label in `--text-3`. The label comes back while the model reads the results of its calls. No shimmer, no skeleton.
- Stopped. The partial reply stays. A small `Stopped` label under it.
- Error. A neutral inline notice with the message and a retry action. No red.

## Motion

Use one of these moves for anything new. They live in `src/app.css`, except `linger`, which is in `src/lib/linger.ts`.

| Move | Where | What happens |
| --- | --- | --- |
| Pour, `.pour` | Drawer, model menu, confirm dialog | The panel grows out of the button that opened it, squeezed and blurred at first. It goes back the same way. |
| Flow, `.flow` and `.drop` | Header controls, chats, models | One droplet is the highlight of the whole group. It glides to the control under the pointer. |
| Give, `--give` | Buttons and links | The control yields to a press at once and springs back. The wider it is, the less it yields. |
| Light, `.glass::after` | Glass panels | The edge near the pointer catches light. A focused composer is lit all around. |
| Condense, `.condense` | Greeting, suggestions, provider cards, documents, notices | Something new appears. Glass grows from a drop. Everything else sharpens out of a blur. |
| Evaporate, `linger` | Deleted chats, providers, and documents | The row blurs away and the ones below move up. |
| Swap, `.swap` | Theme icon, send and stop | One icon turns into the other in the same place. |

Three tokens hold the timing. Each is a duration and the curve of a spring.

| Token | Length | Passes its target by | For |
| --- | --- | --- | --- |
| `--spring-panel` | 520ms | 4% | Panels and the droplet |
| `--spring-control` | 480ms | 16% | Presses and icons |
| `--settle` | 280ms | Nothing | Heights, and everything that leaves |

- Glass buttons and links also grow by 2% on hover.
- Theme switch: instant. No crossfade.
- Backdrop: the only motion that never stops. See [Backdrop](#backdrop).
- Animate the glass, never an element around it. Opacity, a filter, or a mask on a parent makes the glass inside look flat.
- Respect `prefers-reduced-motion`. Motion collapses to instant, and the backdrop is one still frame. The composer still lights up, without the wave.

The GPU compiles programs for an effect the first time it draws it. One takes 5 to 40ms, and a few in a row stall the motion. Three rules keep that out of sight:

- The drawer pours once in advance, about a second and a half after the page opens, too faint to see.
- Every panel starts from the same squeezed shape. Another shape would need more programs.
- A moving gradient changes its size, not its stops. Each new set of stops would need another program.

After a change to a motion, watch it in a browser that was just started. The second time always looks smooth.

## Accessibility

- Every interactive element shows a visible focus ring in `--text-1`. The composer is the exception, its edge lights up instead. With reduced transparency or forced colors there is no glass to light, so the composer gets the ring too.
- Icon buttons carry `aria-label`. The drawer exposes dialog semantics. It traps focus in `open` mode only.
- The composer is a real textarea with a visible label. Enter and Shift+Enter behavior is announced in the hint text.
- Text on glass meets WCAG AA over any backdrop. The lowest rendered contrast was 4.59:1 with the lens and 4.72:1 with the plain blur. The backdrops were solid black, white, red, blue, and yellow, black and white stripes, and the app's own text. Measure again after a change to a glass token or the lens.
- Moving light is brighter for a moment on the dark theme. While a wave passes or a suggestion is pressed, the lowest contrast is 4.62:1 over the app's own text and 3.39:1 over pure white. At rest and in focus the light stays in the edge, away from the text.
- Text on the backdrop meets WCAG AA at the brightest point of the arc. In a conversation the lowest contrast is 4.53:1, for `--text-3` on the dark theme. The greeting on the empty screen is large text, which needs 3:1, and gets 3.76:1. Only `--text-1` is safe on the empty screen. Measure again after a change to the light levels in `background.glsl` or an `--ambient-*` token.

## Assumptions you can veto

- Destructive actions stay monochrome with confirmation. If delete feels unsafe without color, add one restrained red later.
- The model picker lives in the header. It could move above the composer instead.
- The first visit follows the system preference. A forced default dark theme is one line to change.

## What v1 design does not include

- Accent colors in the interface, brand marks, avatars, illustrations.
- Animated message entrances, typing indicators beyond the caret, shimmer effects.
- A landing page or marketing surface. The app opens straight into the chat.
