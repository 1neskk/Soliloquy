import type { ModelInfo } from "../../domain/types";

/** Basalt and OpenRouter report `context_length`. Anthropic reports `max_input_tokens`. */
function contextLength(entry: Record<string, unknown>): number | null {
	const reported = [entry.context_length, entry.max_input_tokens];
	return reported.find((value): value is number => typeof value === "number" && value > 0) ?? null;
}

export function parseModels(body: string): ModelInfo[] {
	let parsed: unknown;
	try {
		parsed = JSON.parse(body);
	} catch {
		throw new Error("Malformed models response: invalid JSON");
	}
	if (typeof parsed !== "object" || parsed === null || !Array.isArray((parsed as { data?: unknown }).data)) {
		throw new Error("Malformed models response: expected a data array");
	}
	return (parsed as { data: unknown[] }).data.map((entry) => {
		if (typeof entry !== "object" || entry === null || typeof (entry as { id?: unknown }).id !== "string") {
			throw new Error("Malformed models response: expected string model ids");
		}
		return {
			id: (entry as { id: string }).id,
			contextLength: contextLength(entry as Record<string, unknown>)
		};
	});
}
