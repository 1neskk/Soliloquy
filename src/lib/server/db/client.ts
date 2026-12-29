import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { schema } from "./schema";

export type AppDatabase = BetterSQLite3Database<typeof schema> & {
	$client: Database.Database;
};

function migrationsDir(): string {
	return resolve(process.cwd(), "drizzle");
}

export function runMigrations(db: AppDatabase): void {
	const sqlite = db.$client;

	sqlite.exec(
		"CREATE TABLE IF NOT EXISTS __migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)"
	);

	const applied = new Set(
		sqlite
			.prepare("SELECT name FROM __migrations")
			.all()
			.map((row: unknown) => (row as { name: string }).name)
	);

	const files = readdirSync(migrationsDir())
		.filter((file) => file.endsWith(".sql"))
		.sort();

	for (const file of files) {
		if (applied.has(file)) {
			continue;
		}
		const sql = readFileSync(join(migrationsDir(), file), "utf8");
		const apply = sqlite.transaction(() => {
			sqlite.exec(sql);
			sqlite
				.prepare("INSERT INTO __migrations (name, applied_at) VALUES (?, ?)")
				.run(file, new Date().toISOString());
		});
		apply();
	}
}

export function createDatabase(path: string): AppDatabase {
	if (path !== ":memory:") {
		mkdirSync(dirname(resolve(path)), { recursive: true });
	}

	const sqlite = new Database(path);
	sqlite.pragma("foreign_keys = ON");
	sqlite.pragma("journal_mode = WAL");
	sqlite.pragma("busy_timeout = 5000");

	const db = drizzle(sqlite, { schema });
	runMigrations(db);
	return db;
}

export function closeDatabase(db: AppDatabase): void {
	db.$client.close();
}

const databases = new Map<string, AppDatabase>();

export function getDatabase(
	path: string = process.env.DATABASE_PATH ?? "./data/chat.db"
): AppDatabase {
	const key = resolve(path);
	let db = databases.get(key);
	if (!db) {
		db = createDatabase(path);
		databases.set(key, db);
	}
	return db;
}
