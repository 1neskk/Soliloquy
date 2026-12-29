import type { Source } from "../../domain/types";

/** Reads "example.com/a" as an https address. Null when the text is no address. */
export function toWebAddress(text: string): URL | null {
	const trimmed = text.trim();
	return URL.parse(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
}

function withoutFragment(url: URL): string {
	const copy = new URL(url);
	copy.hash = "";
	return copy.href;
}

/** A person leaves out the scheme and does not care about a slash at the end. */
function asWritten(url: URL): string {
	return `${url.host}${url.pathname}${url.search}`.replace(/\/$/, "");
}

/** "(see example.com/a_(b))." ends in three characters, and one of them belongs to the address. */
const MAX_PUNCTUATION = 5;

/** Every address that a person can mean, with and without the punctuation around it. */
function writtenAddresses(text: string): string[] {
	const addresses: string[] = [];
	for (const word of text.split(/[\s<>"`]+/)) {
		let candidate = word.replace(/^.*?(?=https?:\/\/)|^[^\p{L}\p{N}]+/iu, "");
		// Without a scheme, only a dot tells an address from a word.
		for (let cut = 0; cut <= MAX_PUNCTUATION && /^https?:\/\/|\./i.test(candidate); cut += 1) {
			const url = toWebAddress(candidate);
			if (url) addresses.push(asWritten(url));
			const shorter = candidate.replace(/[^\p{L}\p{N}/]$/u, "");
			if (shorter === candidate) break;
			candidate = shorter;
		}
	}
	return addresses;
}

/** Whether an address was found by a tool or written by the user. Nobody else can bring one in. */
export function isKnown(url: URL, sources: Source[], userTexts: string[]): boolean {
	const address = withoutFragment(url);
	const written = asWritten(url);
	return (
		sources.some((source) => withoutFragment(new URL(source.url)) === address) ||
		userTexts.some((text) => writtenAddresses(text).includes(written))
	);
}
