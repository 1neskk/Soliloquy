import { Parser } from "htmlparser2";

/** The parser takes quadratic time in the depth of a page. Real pages stay under 50. */
const MAX_DEPTH = 256;
/** A shorter main part is a frame that a script fills in, or no main part at all. */
const MIN_MAIN_LENGTH = 200;
export const MAX_TITLE_LENGTH = 200;

const elements = (names: string) => new Set(names.split(" "));
// Forms stay, because some sites put the whole page into one.
const SKIPPED = elements(
	"title script style nav header footer aside button svg noscript template iframe select"
);
const PARAGRAPHS = elements("p h1 h2 h3 h4 h5 h6 blockquote pre figure table main article section");
const LINES = elements("address br caption dd details div dl dt figcaption form hr li ol summary tr ul");

/** One line without extra whitespace. A cut never leaves half a character. */
export function oneLine(text: string, maxLength: number): string {
	return text.replace(/\s+/g, " ").trim().slice(0, maxLength).toWellFormed();
}

/** What stands between two pieces of text. The larger one wins. */
enum Gap {
	None,
	Space,
	Line,
	Paragraph
}
const GAPS = ["", " ", "\n", "\n\n"];

class Writer {
	#pieces: string[] = [];
	#gap = Gap.None;

	gap(gap: Gap) {
		this.#gap = Math.max(this.#gap, gap);
	}

	/** Keeps the text as it is. */
	raw(text: string) {
		this.#pieces.push(GAPS[this.#gap], text);
		this.#gap = Gap.None;
	}

	words(text: string) {
		const line = text.replace(/\s+/g, " ");
		if (line.startsWith(" ")) this.gap(Gap.Space);
		if (line.trim()) this.raw(line.trim());
		if (line.endsWith(" ")) this.gap(Gap.Space);
	}

	toString(): string {
		return this.#pieces.join("").trim();
	}
}

class TooDeep extends Error {}

/** The text of a page as a reader sees it: no menus, no scripts, one line per table row. */
export function toText(html: string): { title: string; text: string } {
	const all = new Writer();
	const main = new Writer();
	let title: string | null = null;
	let inTitle = false;
	let depth = 0;
	/** The depth of the element that hides everything inside it. */
	let hiddenAt = Infinity;
	let mains = 0;
	let pres = 0;
	let inCell = false;
	let rowIsEmpty = true;

	const write = (action: (writer: Writer) => void) => {
		if (hiddenAt < Infinity) return;
		action(all);
		if (mains > 0) action(main);
	};
	const separate = (name: string) => {
		const gap = PARAGRAPHS.has(name) ? Gap.Paragraph : LINES.has(name) ? Gap.Line : Gap.None;
		write((writer) => writer.gap(inCell ? Math.min(gap, Gap.Space) : gap));
	};

	const parser = new Parser({
		onopentagname(name) {
			depth += 1;
			if (depth > MAX_DEPTH) throw new TooDeep();
			if (name === "title" && title === null && hiddenAt === Infinity) {
				title = "";
				inTitle = true;
			}
			if (SKIPPED.has(name)) hiddenAt = Math.min(hiddenAt, depth);
			if (name === "main" || name === "article") mains += 1;
			if (name === "pre") pres += 1;
			if (name === "tr") {
				inCell = false;
				rowIsEmpty = true;
			}
			separate(name);
			if (name === "td" || name === "th") {
				if (!rowIsEmpty) write((writer) => writer.words(" | "));
				rowIsEmpty = false;
				inCell = true;
			}
			if (name === "li") write((writer) => writer.words("- "));
		},
		onattribute(name) {
			if (name === "hidden") hiddenAt = Math.min(hiddenAt, depth);
		},
		ontext(text) {
			if (inTitle) title += text;
			else write((writer) => (pres > 0 ? writer.raw(text) : writer.words(text)));
		},
		onclosetag(name) {
			if (name === "title") inTitle = false;
			if (name === "td" || name === "th") inCell = false;
			separate(name);
			if (name === "main" || name === "article") mains -= 1;
			if (name === "pre") pres -= 1;
			if (hiddenAt === depth) hiddenAt = Infinity;
			depth -= 1;
		}
	});
	try {
		parser.end(html);
	} catch (error) {
		// What came before the deepest part is still worth reading.
		if (!(error instanceof TooDeep)) throw error;
	}

	const mainText = main.toString();
	return {
		title: oneLine(title ?? "", MAX_TITLE_LENGTH),
		text: mainText.length >= MIN_MAIN_LENGTH ? mainText : all.toString()
	};
}
