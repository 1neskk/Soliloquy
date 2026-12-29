import { getChatRegistry } from "$lib/server/chat/registry";

export async function GET() {
	const results = [];
	for (const entry of getChatRegistry().all()) {
		try {
			results.push({
				providerId: entry.id,
				name: entry.name,
				models: await entry.provider.listModels()
			});
		} catch {
			// A provider that cannot list models is skipped, not fatal.
		}
	}
	return Response.json(results);
}
