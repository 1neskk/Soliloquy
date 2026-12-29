import adapter from "@sveltejs/adapter-node";
import { vitePreprocess } from "@sveltejs/vite-plugin-svelte";

export default {
	preprocess: vitePreprocess(),
	kit: {
		adapter: adapter(),
		// A reply is rendered as HTML, and a document can tell a model what to write. Without this, an
		// image in the reply could carry text of the documents to another server.
		csp: {
			directives: {
				"default-src": ["self"],
				"script-src": ["self"],
				"style-src": ["self", "unsafe-inline"],
				"img-src": ["self", "data:"],
				// Vite puts small KaTeX fonts into the stylesheet.
				"font-src": ["self", "data:"],
				// default-src does not cover forms, and a reply can contain one.
				"form-action": ["self"]
			}
		}
	}
};
