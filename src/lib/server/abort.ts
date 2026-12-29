/** Rejects with the reason of the signal once it aborts, and never resolves. */
export function aborted(signal: AbortSignal): Promise<never> {
	return new Promise((_, reject) => {
		if (signal.aborted) reject(signal.reason);
		else signal.addEventListener("abort", () => reject(signal.reason), { once: true });
	});
}

/**
 * Gives the work a signal that aborts with the given one, when the time is up, and when the work is
 * done. Rejects as soon as one of the first two happens, even if the work goes on.
 */
export async function withTimeout<T>(
	signal: AbortSignal,
	seconds: number,
	work: (signal: AbortSignal) => Promise<T>
): Promise<T> {
	const timeout = new AbortController();
	const timer = setTimeout(
		() => timeout.abort(new Error(`No answer within ${seconds} seconds.`)),
		seconds * 1000
	);
	const either = AbortSignal.any([signal, timeout.signal]);
	try {
		return await Promise.race([aborted(either), work(either)]);
	} finally {
		clearTimeout(timer);
		// Closes the connections that the work left open.
		timeout.abort();
	}
}
