import { getDatabase } from "$lib/server/db/client";
import { createRepositories } from "$lib/server/db/repositories";
import { getChatRegistry } from "$lib/server/chat/registry";
import { parseJsonBody } from "$lib/server/chat/schemas";
import { providerInputSchema } from "$lib/server/providers/schemas";

export function GET() {
	return Response.json(createRepositories(getDatabase()).providers.list());
}

export async function POST({ request }: { request: Request }) {
	const parsed = await parseJsonBody(request, providerInputSchema);
	if (parsed instanceof Response) {
		return parsed;
	}
	const repos = createRepositories(getDatabase());
	const created = repos.providers.create(parsed);
	getChatRegistry().reload();
	const summary = repos.providers.get(created.id);
	if (!summary) {
		return Response.json({ error: "Provider not found" }, { status: 404 });
	}
	return Response.json(summary, { status: 201 });
}
