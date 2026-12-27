import { resolve } from "node:path";
import { getDatabase } from "../db/client";
import { createProviderRegistry } from "../providers/registry";

type ChatRegistry = ReturnType<typeof createProviderRegistry>;

let cached: { path: string; registry: ChatRegistry } | null = null;

/**
 * Lazy singleton registry for route handlers, built over the same database
 * getDatabase() serves. A changed DATABASE_PATH rebuilds it, so tests can
 * point the handlers at a temp database. The run service takes a registry
 * as a parameter and never uses this accessor, so tests inject their own.
 */
export function getChatRegistry(): ChatRegistry {
	const path = process.env.DATABASE_PATH ?? "./data/chat.db";
	if (cached?.path === resolve(path)) {
		return cached.registry;
	}
	const registry = createProviderRegistry(getDatabase(path));
	cached = { path: resolve(path), registry };
	return registry;
}
