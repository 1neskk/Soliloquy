import { getDatabase } from "$lib/server/db/client";
import { createRepositories } from "$lib/server/db/repositories";

export function GET() {
	return Response.json(createRepositories(getDatabase()).documents.list());
}
