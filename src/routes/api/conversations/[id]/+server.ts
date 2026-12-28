import { z } from "zod";
import { MAX_TITLE_LENGTH } from "$lib/chat/types";
import { asConversationId } from "$lib/domain/types";
import { parseJsonBody } from "$lib/server/chat/schemas";
import { getDatabase } from "$lib/server/db/client";
import { createRepositories } from "$lib/server/db/repositories";

const renameSchema = z.object({
	title: z.string().trim().min(1).max(MAX_TITLE_LENGTH)
});

export function GET({ params }: { params: { id: string } }) {
	const repos = createRepositories(getDatabase());
	const conversation = repos.conversations.get(asConversationId(params.id));
	if (!conversation) {
		return Response.json({ error: "Conversation not found" }, { status: 404 });
	}
	return Response.json({
		conversation,
		messages: repos.messages.listByConversation(conversation.id)
	});
}

export async function PATCH({
	request,
	params
}: {
	request: Request;
	params: { id: string };
}) {
	const parsed = await parseJsonBody(request, renameSchema);
	if (parsed instanceof Response) {
		return parsed;
	}
	const conversation = createRepositories(getDatabase()).conversations.rename(
		asConversationId(params.id),
		parsed.title
	);
	if (!conversation) {
		return Response.json({ error: "Conversation not found" }, { status: 404 });
	}
	return Response.json(conversation);
}

export function DELETE({ params }: { params: { id: string } }) {
	const deleted = createRepositories(getDatabase()).conversations.delete(
		asConversationId(params.id)
	);
	if (!deleted) {
		return Response.json({ error: "Conversation not found" }, { status: 404 });
	}
	return new Response(null, { status: 204 });
}
