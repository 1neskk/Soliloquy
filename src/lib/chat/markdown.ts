import DOMPurify from "dompurify";
import { Marked, type Tokens } from "marked";
import { escapeHtml } from "./escape";
import { mathExtension } from "./math";
import { outHref } from "./out";

const copyIcon =
	'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';

/** The only HTML that a reply may write. Without attributes it cannot link, load, or cover anything. */
const PLAIN_TAG =
	/&lt;(\/?(?:b|br|details|em|i|kbd|mark|p|s|small|strong|sub|summary|sup|u))\s*\/?&gt;/gi;

function renderCodeBlock(token: Tokens.Code): string {
	const lang = token.lang?.trim() || "text";
	const label = escapeHtml(lang);
	const code = escapeHtml(token.text);
	return `<div class="codeblock"><header><span class="lang">${label}</span><button class="icon-btn" data-copy-code data-code="${code}" aria-label="Copy code">${copyIcon}</button></header><pre><code class="language-${label}">${code}</code></pre></div>`;
}

const instance = new Marked({
	gfm: true,
	breaks: false,
	renderer: {
		code(token: Tokens.Code): string {
			return renderCodeBlock(token);
		},
		html({ text }: Tokens.HTML | Tokens.Tag): string {
			return escapeHtml(text).replace(PLAIN_TAG, "<$1>");
		}
	}
});
instance.use(mathExtension);

// A link to another site opens in a new tab, because leaving the page ends the replies in progress.
// The site does not learn the address of this app. There is no DOM on the server, so no hooks either.
if (DOMPurify.isSupported) {
	DOMPurify.addHook("afterSanitizeAttributes", (node) => {
		const href = node.getAttribute("href");
		const url = href === null ? null : URL.parse(href, location.href);
		if (!url || !/^https?:$/.test(url.protocol) || url.origin === location.origin) return;
		node.setAttribute("href", outHref(url.href));
		node.setAttribute("title", url.href);
		node.setAttribute("target", "_blank");
		node.setAttribute("rel", "noopener noreferrer");
	});
}

/** Render markdown to sanitized HTML, with KaTeX math and code blocks. */
export function renderMarkdown(source: string): string {
	const html = instance.parse(source) as string;
	return DOMPurify.sanitize(html, {
		ADD_TAGS: [],
		ADD_ATTR: ["data-code", "data-copy-code", "class", "aria-label", "aria-hidden"]
	});
}
