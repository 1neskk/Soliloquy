import { getDatabase } from "$lib/server/db/client";
import { createRepositories } from "$lib/server/db/repositories";

/** The stored prompts, or an empty array when there are none. Never asks a model. */
export function GET() {
	return Response.json(createRepositories(getDatabase()).suggestions.list());
}
