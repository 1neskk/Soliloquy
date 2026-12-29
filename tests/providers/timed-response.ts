import { vi } from "vitest";

/**
 * A stream that moves the faked `performance` clock before it hands over each chunk. Nothing is
 * queued ahead, so the clock moves only when the provider reads.
 */
export function timedResponse(chunks: [delayMs: number, frames: string][]): Response {
	const encoder = new TextEncoder();
	const rest = [...chunks];
	const body = new ReadableStream<Uint8Array>(
		{
			pull(controller) {
				const next = rest.shift();
				if (!next) {
					controller.close();
					return;
				}
				vi.advanceTimersByTime(next[0]);
				controller.enqueue(encoder.encode(next[1]));
			}
		},
		{ highWaterMark: 0 }
	);
	return new Response(body, {
		status: 200,
		headers: { "Content-Type": "text/event-stream" }
	});
}

/** One `data:` line for each payload. */
export function frames(...payloads: unknown[]): string {
	return payloads.map((payload) => `data: ${JSON.stringify(payload)}\n\n`).join("");
}
