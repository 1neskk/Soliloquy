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
