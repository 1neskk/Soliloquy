# Design

Visual direction for the chat interface. `docs/plan.md` owns behavior and data shapes. This file owns how it looks. Change a decision here and the implementation follows.

Visual reference: `docs/mockups/chat-ui.html`. Open it in a browser. It shows both themes, the drawer, the empty state, and a streaming demo. The dashed "Preview" pill at the bottom right is mockup-only, not part of the design. Math in the mockup is styled text, not KaTeX.

## Decisions, 2026-12-27

- Vibe. Clean and minimal. Claude and ChatGPT in spirit: neutral, calm, built for reading long answers.
- Theme. Light and dark, both designed, with a manual toggle. First visit follows the system preference. The choice persists in local storage.
- Messages. Full width and plain. No bubbles. Roles are told by a small label above each message.
- Sidebar. Overlay drawer. Hidden by default, slides in from the left over a scrim.
- Accent. Monochrome only. One gray scale, two themes. Emphasis comes from weight and lightness, never hue.
- Type. Inter for interface and message text. JetBrains Mono for code. Both self hosted.
- Composer. A floating glass card, centered in the reading column, docked above the bottom edge.
- Density. Comfortable. A 720px reading column, 16px message text, generous line height.
- Glassmorphism. Chrome only. The composer, the drawer, menus, and the header pills are glass. The chat column stays a solid canvas.

## Principles

- Reading first. The chat column is a quiet, solid surface. Nothing blurs, shimmers, or competes with the text. Code and math need contrast, and glass over streaming text smears while tokens arrive.
- Glass is chrome, not content. Floating surfaces that never scroll get the treatment: translucent panel, backdrop blur, hairline border, soft shadow. Scrolling content never gets it. Backdrop blur is GPU work, so it stays on a handful of static surfaces.
- Monochrome discipline. One scale, two themes. The inverted button (dark on light, light on dark) is the only strong emphasis. If a screen needs color to communicate, the design is wrong, not the palette.
- Calm motion. Drawer slides, focus changes, and hover states move in 150 to 200 milliseconds. Messages do not animate in. Reading stability beats flair.

## Tokens

Define these in `src/app.css` as Tailwind v4 `@theme` values driven by CSS variables. Light values on `:root`, dark values under `[data-theme="dark"]`. An inline script in `app.html` sets the theme before first paint so there is no flash.

### Color

| Token | Light | Dark |
| --- | --- | --- |
| `--bg` | `#FAFAFA` | `#0A0A0A` |
| `--surface` | `#FFFFFF` | `#141414` |
| `--surface-2` (code) | `#F5F5F5` | `#111111` |
| `--glass` | `rgba(255, 255, 255, 0.72)` | `rgba(22, 22, 22, 0.62)` |
| `--glass-border` | `rgba(0, 0, 0, 0.08)` | `rgba(255, 255, 255, 0.10)` |
| `--text-1` | `#171717` | `#FAFAFA` |
| `--text-2` | `#525252` | `#A3A3A3` |
| `--text-3` | `#737373` | `#8A8A8A` |
| `--hairline` | `#E5E5E5` | `#262626` |
| `--invert-bg` | `#171717` | `#FAFAFA` |
| `--invert-fg` | `#FAFAFA` | `#0A0A0A` |
| `--scrim` | `rgba(0, 0, 0, 0.32)` | `rgba(0, 0, 0, 0.55)` |

All secondary text meets WCAG AA on its background in both themes. Glass panels get a solid `--surface` fallback when `backdrop-filter` is unavailable.

### Type

- Sans. Inter, weights 400, 500, 600. Load through `@fontsource/inter` so nothing comes from a third party CDN.
- Mono. JetBrains Mono, weights 400, 500, through `@fontsource/jetbrains-mono`.
- Message body. 16px, line height 1.65.
- Interface. 14px, line height 1.5.
- Meta and labels. 13px. Micro text (hints, timestamps). 12px.
- Empty state greeting. 30px, weight 600, letter spacing -0.02em.

### Shape and space

- Radius. Composer and drawer 16px. Code blocks 12px. Pills full round. Buttons 10px.
- Reading column. Max width 720px, centered, 24px side padding on desktop, 16px on mobile.
- Message rhythm. 28px between messages. Role label sits 6px above its message.
- Composer. Docked 24px above the bottom edge on desktop, 16px on mobile. Same 720px width as the column.
- Drawer. 300px wide, 85vw max on mobile.

### Glass recipe

```css
.glass {
  background: var(--glass);
  -webkit-backdrop-filter: blur(20px) saturate(1.4);
  backdrop-filter: blur(20px) saturate(1.4);
  border: 1px solid var(--glass-border);
  box-shadow: 0 10px 36px rgba(0, 0, 0, 0.08), 0 1px 3px rgba(0, 0, 0, 0.06);
}
```

In dark the shadow deepens. One recipe everywhere. No per component glass values.

## Layout

### Header controls

No header bar. The controls float on the canvas in a row at the top of the column: menu button (opens the drawer) and model picker on the left, theme toggle and settings link on the right. All are glass pills. The row stays transparent so the canvas reads as one surface.

### Chat column

Messages stack vertically in the reading column. User messages and assistant messages are the same width. A small role label above each message names the sender: `You`, or the model name for assistant replies. No avatars. Message actions (copy) appear on hover at the end of a message, in `--text-3`, never in color.

### Composer

A glass card holding a growing textarea. Enter sends, Shift+Enter adds a line. The send button is a round inverted button, disabled when the field is empty. While streaming it becomes a stop button. Under the card, a 12px hint in `--text-3`: `Enter to send · Shift+Enter for a new line`. The card grows to eight rows, then scrolls internally.

### Drawer

Fixed overlay from the left, glass panel, scrim over the rest. Top: a New chat button (inverted). Below: the conversation list, title on one line, relative time under it. The active conversation is marked with a filled row, not color. Footer: a settings link. Close on scrim click, Escape, or selecting a conversation. Focus returns to the menu button on close.

### Empty state

Centered in the column: the greeting `What can I help with?` in display type, then the composer below it. A row of three suggestion prompts as glass pills. Clicking one fills the composer and focuses it. Suggestions are static in v1.

### Settings page

Same tokens, no drawer. A page heading, then provider rows as solid cards: name, kind, base URL, enabled toggle, test and edit actions. The form is a glass card with labeled fields. Destructive actions (delete) stay monochrome and ask for confirmation.

### Responsive

Below 640px the column padding drops to 16px and the composer spans the width minus 16px margins. The drawer takes 85vw. The header keeps all four controls. Nothing requires two fingers or a hover.

## Components

- Model picker. A glass pill showing the current model name and a chevron. Opens a menu of enabled providers and their models, grouped by provider. Keyboard navigable.
- Theme toggle. A glass circle with a sun or moon icon. One click flips the theme and persists the choice.
- Code block. Solid `--surface-2` background, hairline border, 12px radius. Header row with the language label and a copy button. Highlighting uses the `github` and `github-dark` themes, which stay close to neutral.
- Math. KaTeX output sits on the canvas, not in a box. Display math gets its own block with vertical breathing room.
- Streaming. A thin blinking caret at the end of the growing message. While waiting for the first token, a small `Thinking…` label in `--text-3`. No shimmer, no skeleton.
- Stopped. The partial reply stays. A small `Stopped` label under it.
- Error. A neutral inline notice with the message and a retry action. No red.

## Motion

- Drawer and menus: 180ms ease-out slide and fade.
- Hover and focus: 150ms.
- Theme switch: instant. No crossfade.
- Respect `prefers-reduced-motion`. Motion collapses to instant.

## Accessibility

- Every interactive element shows a visible focus ring in `--text-1`.
- Icon buttons carry `aria-label`. The drawer exposes dialog semantics and traps focus while open.
- The composer is a real textarea with a visible label. Enter and Shift+Enter behavior is announced in the hint text.
- Contrast checked per token above. Glass text is only used on static panels over the quiet canvas, never over scrolling content.

## Assumptions you can veto

- Destructive actions stay monochrome with confirmation. If delete feels unsafe without color, add one restrained red later.
- Suggestion prompts in the empty state are static text. They can become model generated later.
- The model picker lives in the header. It could move above the composer instead.
- Code highlighting uses `github` / `github-dark`. Switch themes if the muted look reads poorly on real code.
- The first visit follows the system preference. A forced default dark theme is one line to change.

## What v1 design does not include

- Accent colors, brand marks, avatars, illustrations.
- Animated message entrances, typing indicators beyond the caret, shimmer effects.
- A landing page or marketing surface. The app opens straight into the chat.
