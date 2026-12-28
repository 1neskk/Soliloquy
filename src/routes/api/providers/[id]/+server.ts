import { z } from "zod";
import { getDatabase } from "$lib/server/db/client";
import { createRepositories } from "$lib/server/db/repositories";
import { getChatRegistry } from "$lib/server/chat/registry";
import { parseJsonBody } from "$lib/server/chat/schemas";
import { providerInputSchema } from "$lib/server/providers/schemas";
import { asProviderId } from "$lib/domain/types";

export async function PUT({ request, params }: { request: Request; params: { id: string } }) {
	const parsed = await parseJsonBody(request, providerInputSchema);
	if (parsed instanceof Response) {
		return parsed;
	}
	const updated = createRepositories(getDatabase()).providers.update(
		asProviderId(params.id),
		parsed
	);
	if (!updated) {
		return Response.json({ error: "Provider not found" }, { status: 404 });
	}
	getChatRegistry().reload();
	return Response.json(updated);
}

const permissionSchema = z.object({ readsDocuments: z.boolean() });

/** Lets the models of a provider search the documents, or stops them. */
export async function PATCH({ request, params }: { request: Request; params: { id: string } }) {
	const parsed = await parseJsonBody(request, permissionSchema);
	if (parsed instanceof Response) {
		return parsed;
	}
	const updated = createRepositories(getDatabase()).providers.setReadsDocuments(
		asProviderId(params.id),
		parsed.readsDocuments
	);
	if (!updated) {
		return Response.json({ error: "Provider not found" }, { status: 404 });
	}
	return Response.json(updated);
}

export function DELETE({ params }: { params: { id: string } }) {
	const deleted = createRepositories(getDatabase()).providers.delete(
		asProviderId(params.id)
	);
	if (!deleted) {
		return Response.json({ error: "Provider not found" }, { status: 404 });
	}
	getChatRegistry().reload();
	return new Response(null, { status: 204 });
}
