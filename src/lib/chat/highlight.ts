import type { HLJSApi } from "highlight.js";

let hljsPromise: Promise<HLJSApi> | undefined;

/** Highlight the code blocks under `root`. Loads highlight.js on first use. */
export async function highlightCodeBlocks(root: HTMLElement): Promise<void> {
	hljsPromise ??= import("highlight.js/lib/common").then((module) => module.default);
	const hljs = await hljsPromise;
	for (const code of root.querySelectorAll<HTMLElement>("pre code:not([data-highlighted])")) {
		const language = /(?:^|\s)language-(\S+)/.exec(code.className)?.[1];
		if (!language || !hljs.getLanguage(language)) continue;
		// Not highlightElement: it reads the class names language-c++ and language-c# as "c".
		code.innerHTML = hljs.highlight(code.textContent ?? "", {
			language,
			ignoreIllegals: true
		}).value;
		code.dataset.highlighted = "yes";
	}
}
