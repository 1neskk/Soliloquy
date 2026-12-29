const MAX_PART_LENGTH = 1200;

/**
 * Cuts a text into parts, by default of the length that suits the search. A part ends after a
 * paragraph if it can, or else after a word. The parts joined together are the exact text.
 */
export function splitText(text: string, maxLength = MAX_PART_LENGTH): string[] {
	const parts: string[] = [];
	let rest = text;
	while (rest.length > maxLength) {
		const end = cutPosition(rest.slice(0, maxLength));
		parts.push(rest.slice(0, end));
		rest = rest.slice(end);
	}
	parts.push(rest);
	return parts;
}

function cutPosition(window: string): number {
	const paragraph = [...window.matchAll(/\n\s*\n/g)].at(-1);
	// An early break would leave a heading alone in its part, away from the text it is about.
	if (paragraph && paragraph.index >= window.length / 2) {
		return paragraph.index + paragraph[0].length;
	}
	const space = window.search(/\s\S*$/);
	if (space > 0) return space + 1;
	// A character outside the basic plane is two code units, which have to stay together.
	return /[\uD800-\uDBFF]$/.test(window) ? window.length - 1 : window.length;
}
