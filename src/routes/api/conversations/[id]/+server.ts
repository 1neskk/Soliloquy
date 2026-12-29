import { asConversationId } from "$lib/domain/types";
import { getDatabase } from "$lib/server/db/client";
import { createRepositories } from "$lib/server/db/repositories";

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

export function DELETE({ params }: { params: { id: string } }) {
	const deleted = createRepositories(getDatabase()).conversations.delete(
		asConversationId(params.id)
	);
	if (!deleted) {
		return Response.json({ error: "Conversation not found" }, { status: 404 });
	}
	return new Response(null, { status: 204 });
}
