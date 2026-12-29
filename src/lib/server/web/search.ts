import { z } from "zod";
import { withTimeout } from "../abort";
import { MAX_TITLE_LENGTH, oneLine } from "./text";

const TIME_LIMIT_SECONDS = 15;
const MAX_RESULTS = 8;
const MAX_EXTRACT_LENGTH = 400;

export interface SearchResult {
	title: string;
	/** Always http or https. */
	url: string;
	extract: string;
}

const responseSchema = z.object({
	results: z.array(z.unknown()),
	/** Name and reason. */
	unresponsive_engines: z.array(z.tuple([z.string(), z.string()])).default([])
});

const resultSchema = z
	.object({
		title: z.string(),
		// One engine returns addresses such as http:///url?opi=1. The URL parser takes "url" for the host.
		url: z
			.string()
			.regex(/^https?:\/\/[^/]/i)
			.pipe(z.url({ normalize: true })),
		content: z.string().nullish()
	})
	.transform(
		({ title, url, content }): SearchResult => ({
			title: oneLine(title, MAX_TITLE_LENGTH) || url,
			url,
			extract: oneLine(content ?? "", MAX_EXTRACT_LENGTH)
		})
	);

/** The SearXNG server. Null when web search is off. */
export function webSearchUrl(): string | null {
	return process.env.SEARXNG_URL?.trim() || null;
}

/** Drops the characters that turn a word into a command of SearXNG. */
function plainWords(query: string): string {
	return query
		.split(/\s+/)
		.map((word) => word.replace(/^[!:<]+/, ""))
		.filter(Boolean)
		.join(" ");
}

export function searchWeb(query: string, signal: AbortSignal): Promise<SearchResult[]> {
	return withTimeout(signal, TIME_LIMIT_SECONDS, async (signal) => {
		const server = webSearchUrl();
		if (!server) throw new Error("Web search is not set up.");
		const parameters = new URLSearchParams({ q: plainWords(query), format: "json" });
		const response = await fetch(`${server.replace(/\/+$/, "")}/search?${parameters}`, {
			// This is the guard: "!!g words" makes SearXNG redirect to another site with the words in the
			// address. plainWords only keeps a harmless query with such characters from failing here.
			redirect: "error",
			signal
		}).catch((error: Error & { cause?: NodeJS.ErrnoException }) => {
			// A name with several addresses fails with a code and an empty message.
			const reason = error.cause?.message || error.cause?.code || error.message;
			throw new Error(`The search server did not answer: ${reason}`);
		});
		if (!response.ok) {
			throw new Error(`The search server answered with status ${response.status}.`);
		}
		const body = responseSchema.safeParse(await response.json().catch(() => null));
		if (!body.success) throw new Error("The search server did not send search results.");

		const results = body.data.results.flatMap((entry) => resultSchema.safeParse(entry).data ?? []);
		const blocked = body.data.unresponsive_engines.map(([name, reason]) => `${name} (${reason})`);
		if (results.length === 0 && blocked.length > 0) {
			throw new Error(
				`These search engines did not answer: ${blocked.join(", ")}. This does not mean that nothing exists.`
			);
		}
		return results.slice(0, MAX_RESULTS);
	});
}
