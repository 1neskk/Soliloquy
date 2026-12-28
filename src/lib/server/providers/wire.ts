import type { ProviderEvent } from "./types";

/** The request itself is refused. OpenRouter answers 404 when a model cannot use tools. */
const REJECTED_STATUSES = [400, 404, 422];

export async function failedRequest(response: Response): Promise<ProviderEvent> {
	const body = await response.text().catch(() => "");
	return {
		type: "error",
		message: `Provider request failed with status ${response.status}: ${body.slice(0, 200)}`,
		...(REJECTED_STATUSES.includes(response.status) ? { rejected: true } : {})
	};
}

/** Null when the model wrote anything but a JSON object. Servers refuse such a call when it comes back. */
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
