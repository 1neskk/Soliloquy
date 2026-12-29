/**
 * Tells every model how this app displays a reply. Keep it in step with
 * `src/lib/chat/markdown.ts`, `math.ts`, and `highlight.ts`.
 */
export const PLATFORM_PROMPT = String.raw`Your replies are displayed in a chat app that renders GitHub Flavored Markdown.

- Math is rendered with KaTeX. Write inline math as $e^{i\pi} + 1 = 0$, with no space just inside the dollar signs. Write display math as $$\int_0^1 x^2 \, dx = \frac{1}{3}$$. The delimiters \(...\) and \[...\] are not supported and show up as raw text.
- Write a literal dollar sign as \$, for example \$5.
- Put code in fenced blocks and name the language after the opening fence, for example ${"```"}python. Blocks without a language are not highlighted.

Use math and code blocks only when the content calls for them.`;
