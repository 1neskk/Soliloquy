import type { StreamEvent } from "../domain/types";

/** Type guard for a parsed SSE frame payload. Shape check, not full validation. */
export function isStreamEvent(value: unknown): value is StreamEvent {
	if (typeof value !== "object" || value === null) {
		return false;
	}
	const event = value as Record<string, unknown>;
	if (event.type === "token") {
		return typeof event.text === "string";
	}
	if (event.type === "tool_call") {
		return typeof event.call === "object" && event.call !== null;
	}
	if (event.type === "tool_result") {
		return typeof event.id === "string" && typeof event.result === "object" && event.result !== null;
	}
	if (event.type === "done") {
		return typeof event.stats === "object" && event.stats !== null;
	}
	if (event.type === "error") {
		return typeof event.message === "string";
	}
	return false;
}

function parseFrame(frame: string): StreamEvent | undefined {
	const trimmed = frame.trim();
	if (!trimmed.startsWith("data: ")) {
		return undefined;
	}
	const payload = trimmed.slice("data: ".length).trim();
	if (!payload) {
		return undefined;
	}
	try {
		const parsed: unknown = JSON.parse(payload);
		return isStreamEvent(parsed) ? parsed : undefined;
	} catch {
		// Malformed frames are skipped; later frames still arrive.
		return undefined;
	}
}

/**
 * Read `data: <StreamEvent JSON>\n\n` frames from a streaming response.
 * Partial lines are buffered across chunks. Empty and keep-alive frames
 * are ignored; malformed frames are skipped.
 */
export async function* readStreamEvents(
	response: Response,
	signal?: AbortSignal
): AsyncIterable<StreamEvent> {
	if (!response.body) {
		return;
	}
	const reader = response.body.getReader();
	const decoder = new TextDecoder();
	let buffer = "";
	const onAbort = () => {
		reader.cancel().catch(() => undefined);
	};
	signal?.addEventListener("abort", onAbort, { once: true });
	try {
		for (;;) {
			if (signal?.aborted) {
				return;
			}
			const { done, value } = await reader.read();
			if (done) {
				break;
			}
			buffer += decoder.decode(value, { stream: true });
			let separator = buffer.indexOf("\n\n");
			while (separator !== -1) {
				const frame = buffer.slice(0, separator);
				buffer = buffer.slice(separator + 2);
				const event = parseFrame(frame);
				if (event) {
					yield event;
				}
				separator = buffer.indexOf("\n\n");
			}
		}
		buffer += decoder.decode();
		if (buffer.trim()) {
			const event = parseFrame(buffer);
			if (event) {
				yield event;
			}
		}
	} finally {
		signal?.removeEventListener("abort", onAbort);
		reader.releaseLock();
	}
}
