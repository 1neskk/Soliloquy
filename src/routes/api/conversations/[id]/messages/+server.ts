import { z } from "zod";
import { asConversationId, type StreamEvent } from "$lib/domain/types";
import { getDatabase } from "$lib/server/db/client";
import { createRepositories } from "$lib/server/db/repositories";
import { getChatRegistry } from "$lib/server/chat/registry";
import { runChat, UnknownProviderError } from "$lib/server/chat/run";
import {
	modelRefSchema,
	modelResolves,
	parseJsonBody,
	toModelRef
} from "$lib/server/chat/schemas";

const postMessageSchema = z.object({
	content: z.string().refine((value) => value.trim().length > 0, {
		message: "content must be a non-empty string"
	}),
	model: modelRefSchema.optional()
});

export async function POST({
	request,
	params
}: {
	request: Request;
	params: { id: string };
}) {
	const parsed = await parseJsonBody(request, postMessageSchema);
	if (parsed instanceof Response) {
		return parsed;
	}
	const repos = createRepositories(getDatabase());
	const conversation = repos.conversations.get(asConversationId(params.id));
	if (!conversation) {
		return Response.json({ error: "Conversation not found" }, { status: 404 });
	}
	const model = parsed.model ? toModelRef(parsed.model) : conversation.model;
	if (!modelResolves(getChatRegistry(), model)) {
		return Response.json(
			{ error: `Unknown or disabled provider: ${model.providerId}` },
			{ status: 400 }
		);
	}

	// One controller for the whole run: a client disconnect (request signal
	// or response-stream cancel) aborts the provider request, and the run
	// service persists the partial assistant row with status aborted.
	const controller = new AbortController();
	request.signal?.addEventListener("abort", () => controller.abort(), { once: true });

	let events: AsyncIterable<StreamEvent>;
	try {
		events = runChat({
			repositories: repos,
			registry: getChatRegistry(),
			conversation,
			content: parsed.content,
			model,
			signal: controller.signal
		});
	} catch (error) {
		if (error instanceof UnknownProviderError) {
			return Response.json({ error: error.message }, { status: 400 });
		}
		throw error;
	}

	const stream = new ReadableStream<Uint8Array>({
		async start(streamController) {
			try {
				for await (const event of events) {
					if (controller.signal.aborted) {
						break;
					}
					streamController.enqueue(
						new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`)
					);
					if (event.type === "done" || event.type === "error") {
						break;
					}
				}
			} catch {
				// The run service turns provider failures into error events;
				// a failure here means the stream itself is gone.
			} finally {
				try {
					streamController.close();
				} catch {
					// Already cancelled by the client.
				}
			}
		},
		cancel() {
			controller.abort();
		}
	});

	return new Response(stream, {
		headers: {
			"Content-Type": "text/event-stream",
			"Cache-Control": "no-cache"
		}
	});
}
