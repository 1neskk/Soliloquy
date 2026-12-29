import { z } from "zod";
import { getDatabase } from "$lib/server/db/client";
import { createRepositories } from "$lib/server/db/repositories";
import { getChatRegistry } from "$lib/server/chat/registry";
import {
	modelRefSchema,
	modelResolves,
	parseJsonBody,
	toModelRef
} from "$lib/server/chat/schemas";

const createConversationSchema = z.object({
	model: modelRefSchema,
	title: z.string().min(1).optional(),
	systemPrompt: z.string().default("")
});

export function GET() {
	return Response.json(createRepositories(getDatabase()).conversations.list());
}

export async function POST({ request }: { request: Request }) {
	const parsed = await parseJsonBody(request, createConversationSchema);
	if (parsed instanceof Response) {
		return parsed;
	}
	const model = toModelRef(parsed.model);
	if (!modelResolves(getChatRegistry(), model)) {
		return Response.json(
			{ error: `Unknown or disabled provider: ${model.providerId}` },
			{ status: 400 }
		);
	}
	const conversation = createRepositories(getDatabase()).conversations.create({
		title: parsed.title ?? "New conversation",
		model,
		systemPrompt: parsed.systemPrompt
	});
	return Response.json(conversation, { status: 201 });
}
