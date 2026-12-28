import { extractText } from "unpdf";

export const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;

/** A file that cannot become a document. The message is a sentence for the user. */
export class DocumentError extends Error {
	constructor(
		/** The HTTP status that fits. */
		readonly status: 413 | 415 | 422,
		message: string
	) {
		super(message);
		this.name = "DocumentError";
	}
}

export function checkSize(bytes: number): void {
	if (bytes > MAX_DOCUMENT_BYTES) {
		throw new DocumentError(413, "This file is larger than 20 MB.");
	}
}

/** The text of a PDF or of any UTF-8 file. The content decides which one it is, not the name. */
export async function readText(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
	checkSize(bytes.length);
	const isPdf = new TextDecoder("latin1").decode(bytes.subarray(0, 5)) === "%PDF-";
	const text = isPdf ? await readPdf(bytes) : readUtf8(bytes);
	if (!text.trim()) {
		throw new DocumentError(
			422,
			isPdf ? "This PDF has no text. It may be a scan." : "This file has no text."
		);
	}
	return text;
}

async function readPdf(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
	try {
		const { text } = await extractText(bytes, { mergePages: true });
		// Glyphs that map to no character come out as NUL.
		return text.replaceAll("\0", "");
	} catch {
		throw new DocumentError(422, "This PDF can't be read. It may be damaged or have a password.");
	}
}

function readUtf8(bytes: Uint8Array<ArrayBuffer>): string {
	const refusal = new DocumentError(415, "This file is neither a PDF nor UTF-8 text.");
	let text: string;
	try {
		text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
	} catch {
		throw refusal;
	}
	if (text.includes("\0")) throw refusal;
	return text;
}
