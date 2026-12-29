import type { ToolCall } from "../domain/types";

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
	const { query, document } = parseArguments(call.arguments) ?? {};
	if (call.name === "search_documents") {
		const subject = typeof query === "string" ? `documents for "${query}"` : "documents";
		return { doing: `Searching ${subject}`, done: `Searched ${subject}` };
	}
	if (call.name === "read_document") {
		const subject = typeof document === "string" ? document : "a document";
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
