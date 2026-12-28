import { z } from "zod";
import { getDatabase } from "$lib/server/db/client";
import { createRepositories } from "$lib/server/db/repositories";
import { checkSize, DocumentError, readText } from "$lib/server/documents/extract";
import { splitText } from "$lib/server/documents/split";

// macOS spells an accented letter in a file name as two characters. A model writes it as one.
const nameSchema = z
	.string()
	.normalize()
	.trim()
	.min(1)
	.max(255)
	.regex(/^\P{Cc}*$/u);

/**
 * Adds a document, or replaces the one of that name. The body is the raw file. A form would hit
 * SvelteKit's origin check, which does not know the address behind `tailscale serve`.
 */
export async function PUT({ request, params }: { request: Request; params: { name: string } }) {
	const name = nameSchema.safeParse(params.name);
	if (!name.success) {
		return Response.json({ error: "This file name can't be used." }, { status: 400 });
	}
	try {
		// Before the body is read, so the server does not take in a huge file first.
		checkSize(Number(request.headers.get("content-length")));
		const bytes = new Uint8Array(await request.arrayBuffer());
		// Read now, because the PDF reader takes the buffer and leaves it empty.
		const size = bytes.length;
		const parts = splitText(await readText(bytes));
		const { documents } = createRepositories(getDatabase());
		return Response.json(documents.save(name.data, size, parts));
	} catch (error) {
		if (error instanceof DocumentError) {
			return Response.json({ error: error.message }, { status: error.status });
		}
		throw error;
	}
}

export function DELETE({ params }: { params: { name: string } }) {
	const name = nameSchema.safeParse(params.name);
	if (!name.success || !createRepositories(getDatabase()).documents.delete(name.data)) {
		return Response.json({ error: "Document not found" }, { status: 404 });
	}
	return new Response(null, { status: 204 });
}
