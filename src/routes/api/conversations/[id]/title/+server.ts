import { z } from "zod";
import { asConversationId } from "$lib/domain/types";
import { getChatRegistry } from "$lib/server/chat/registry";
import { modelRefSchema, parseJsonBody, toModelRef } from "$lib/server/chat/schemas";
import { suggestTitle } from "$lib/server/chat/title";
import { getDatabase } from "$lib/server/db/client";
import { createRepositories } from "$lib/server/db/repositories";

const suggestTitleSchema = z.object({ model: modelRefSchema });

// The limit on a request nobody waits for. SvelteKit's request.signal does not
// fire once the body is read, so a client that cancels cannot stop the provider.
const TIMEOUT_MS = 60_000;

/** Suggests a title and saves nothing. The client saves with PATCH. */
export async function POST({
	request,
	params
}: {
	request: Request;
	params: { id: string };
}) {
	const parsed = await parseJsonBody(request, suggestTitleSchema);
	if (parsed instanceof Response) {
		return parsed;
	}
	const messages = createRepositories(getDatabase()).messages.listByConversation(
		asConversationId(params.id)
	);
	if (messages.length === 0) {
		return Response.json({ error: "Conversation not found or empty" }, { status: 404 });
	}
	const model = toModelRef(parsed.model);
	const provider = getChatRegistry().get(model.providerId);
	if (!provider) {
		return Response.json(
			{ error: `Unknown or disabled provider: ${model.providerId}` },
			{ status: 400 }
		);
	}
	try {
		const title = await suggestTitle({
			provider,
			modelId: model.modelId,
			messages,
			signal: AbortSignal.timeout(TIMEOUT_MS)
		});
		return Response.json({ title });
	} catch (error) {
		const message = error instanceof Error ? error.message : "Title request failed";
		return Response.json({ error: message }, { status: 502 });
	}
}
