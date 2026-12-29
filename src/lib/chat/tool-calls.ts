import type { ToolCall, ToolResult } from "../domain/types";

/** Null when the model wrote anything but a JSON object. */
export function parseArguments(text: string): Record<string, unknown> | null {
	try {
		const value: unknown = JSON.parse(text);
		return typeof value === "object" && value !== null && !Array.isArray(value)
			? (value as Record<string, unknown>)
			: null;
	} catch {
		return null;
	}
}

/** What a call does, as the start of a sentence: while it runs, and once it is done. */
function activity(call: ToolCall): { doing: string; done: string } {
	const { query, document, url } = parseArguments(call.arguments) ?? {};
	if (call.name === "search_documents") {
		const subject = typeof query === "string" ? `documents for "${query}"` : "documents";
		return { doing: `Searching ${subject}`, done: `Searched ${subject}` };
	}
	if (call.name === "read_document") {
		const subject = typeof document === "string" ? document : "a document";
		return { doing: `Reading ${subject}`, done: `Read ${subject}` };
	}
	if (call.name === "search_web") {
		const subject = typeof query === "string" ? `the web for "${query}"` : "the web";
		return { doing: `Searching ${subject}`, done: `Searched ${subject}` };
	}
	if (call.name === "read_page") {
		const subject =
			typeof url === "string" ? url.replace(/^https?:\/\//i, "").replace(/\/$/, "") : "a web page";
		return { doing: `Reading ${subject}`, done: `Read ${subject}` };
	}
	return { doing: `Calling ${call.name}`, done: `Called ${call.name}` };
}

/** One line for a tool call. A call without a result runs while the reply streams, or was stopped. */
export function describeCall(call: ToolCall, streaming: boolean): string {
	const { doing, done } = activity(call);
	if (call.result) return call.result.ok ? done : `${doing} failed`;
	return streaming ? `${doing}…` : `${doing} stopped`;
}

export interface ResultPiece {
	text: string;
	/** Set when the text is the address of a source. */
	url?: string;
}

/**
 * Cuts the text of a result where the addresses of its sources are. Joined, the pieces are the exact
 * text. An address has a line of its own, so one that a page mentions does not become a link.
 */
export function resultPieces({ text, sources = [] }: ToolResult): ResultPiece[] {
	const urls = new Set(sources.map((source) => source.url));
	const pieces: ResultPiece[] = [];
	let plain = "";
	for (const [index, line] of text.split("\n").entries()) {
		if (index > 0) plain += "\n";
		if (urls.has(line)) {
			if (plain) pieces.push({ text: plain });
			pieces.push({ text: line, url: line });
			plain = "";
		} else {
			plain += line;
		}
	}
	if (plain) pieces.push({ text: plain });
	return pieces;
}
