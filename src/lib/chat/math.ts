import katex from "katex";
import type { MarkedExtension, Tokens } from "marked";

interface MathToken extends Tokens.Generic {
	display: boolean;
	tex: string;
}

function escapeHtml(value: string): string {
	return value.replace(
		/&/g,
		"&amp;"
	).replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function renderMath(token: MathToken): string {
	const display = token.display;
	try {
		// throwOnError: true so invalid TeX throws here and falls back to the
		// raw source below; with false, KaTeX silently renders unknown
		// commands as red text instead of signalling the error.
		const rendered = katex.renderToString(token.tex, {
			displayMode: display,
			throwOnError: true
		});
		if (!rendered) {
			throw new Error("KaTeX render failed");
		}
		return rendered;
	} catch {
		const raw = escapeHtml(token.raw);
		return display
			? `<div class="math-raw">${raw}</div>`
			: `<span class="math-raw">${raw}</span>`;
	}
}

function renderMathToken(token: Tokens.Generic): string | false | undefined {
	if (token.type !== "mathDisplay" && token.type !== "mathInline") {
		return false;
	}
	return renderMath(token as MathToken);
}

const displayMath = {
	name: "mathDisplay",
	level: "block" as const,
	start(this: void, src: string): number | void {
		const index = src.indexOf("$$");
		return index === -1 ? undefined : index;
	},
	tokenizer(this: void, src: string): MathToken | undefined {
		const match = /^\s*(\$\$)([\s\S]+?)(\$\$)/.exec(src);
		if (!match || !match[2].trim()) {
			return undefined;
		}
		return {
			type: "mathDisplay",
			raw: match[0],
			display: true,
			tex: match[2].trim()
		};
	},
	renderer: renderMathToken
};

const inlineMath = {
	name: "mathInline",
	level: "inline" as const,
	start(this: void, src: string): number | void {
		for (let i = 0; i < src.length; i += 1) {
			if (src[i] === "$" && src[i - 1] !== "\\") {
				return i;
			}
		}
		return undefined;
	},
	tokenizer(this: void, src: string): MathToken | undefined {
		// An escaped dollar is handled by marked's escape tokenizer.
		if (src.startsWith("\\$")) {
			return undefined;
		}
		const displayMatch = /^\$\$([\s\S]+?)\$\$/.exec(src);
		if (displayMatch) {
			if (!displayMatch[1].trim()) {
				return undefined;
			}
			return {
				type: "mathInline",
				raw: displayMatch[0],
				display: true,
				tex: displayMatch[1].trim()
			};
		}
		const match = /^\$([^$\n]+?)\$/.exec(src);
		if (!match) {
			return undefined;
		}
		const tex = match[1];
		// A lone $ with no closing delimiter, or a currency-like
		// "$5 and $10", is plain text.
		if (!tex.trim() || tex.startsWith(" ") || tex.endsWith(" ")) {
			return undefined;
		}
		return {
			type: "mathInline",
			raw: match[0],
			display: false,
			tex
		};
	},
	renderer: renderMathToken
};

/**
 * marked extension handling `$...$` inline math and `$$...$$` display math.
 * Invalid TeX falls back to the raw source instead of throwing.
 */
export const mathExtension: MarkedExtension = {
	extensions: [displayMath, inlineMath]
};
