import { desc, sql } from "drizzle-orm";
import type { DocumentInfo } from "../../domain/types";
import type { AppDatabase } from "./client";
import { documents } from "./schema";

/** One part of the text of a document. Parts count from 1. */
export interface Passage {
	document: string;
	part: number;
	/** How many parts the document has. */
	parts: number;
	text: string;
}

const PASSAGE_COLUMNS = "p.document, p.part, d.parts, p.content AS text";
const PASSAGE_TABLES = "passages AS p JOIN documents AS d ON d.name = p.document";

/** Drizzle cannot describe the full-text table `passages`, so its queries are plain SQL. */
export function createDocumentRepository(db: AppDatabase) {
	const sqlite = db.$client;

	function remove(name: string): boolean {
		sqlite.prepare("DELETE FROM passages WHERE document = ?").run(name);
		return sqlite.prepare("DELETE FROM documents WHERE name = ?").run(name).changes > 0;
	}

	return {
		/** Newest first. */
		list(): DocumentInfo[] {
			return db
				.select()
				.from(documents)
				.orderBy(desc(documents.createdAt), sql`rowid DESC`)
				.all();
		},

		/** Replaces the document of that name. */
		save(name: string, size: number, parts: string[]): DocumentInfo {
			const document = { name, size, parts: parts.length, createdAt: new Date().toISOString() };
			const insert = sqlite.prepare(
				"INSERT INTO passages (document, content, part) VALUES (?, ?, ?)"
			);
			sqlite.transaction(() => {
				remove(name);
				db.insert(documents).values(document).run();
				parts.forEach((text, index) => insert.run(name, text, index + 1));
			})();
			return document;
		},

		delete(name: string): boolean {
			return sqlite.transaction(() => remove(name))();
		},

		/** The passages that share the most telling words with the query, best first. */
		search(query: string, limit: number): Passage[] {
			// Quoted, so nothing in a query can act as search syntax.
			const words = query.match(/[\p{L}\p{N}_][\p{L}\p{M}\p{N}_]*/gu);
			if (!words) return [];
			return sqlite
				.prepare<unknown[], Passage>(
					`SELECT ${PASSAGE_COLUMNS} FROM ${PASSAGE_TABLES}
					WHERE passages MATCH ? ORDER BY p.rank LIMIT ?`
				)
				.all(words.map((word) => `"${word}"`).join(" OR "), limit);
		},

		/** Parts in order from `from` on, for as long as they fit in `maxLength` characters. */
		read(name: string, from: number, maxLength: number): Passage[] {
			const passages: Passage[] = [];
			let length = 0;
			const rows = sqlite
				.prepare<unknown[], Passage>(
					`SELECT ${PASSAGE_COLUMNS} FROM ${PASSAGE_TABLES}
					WHERE p.document = ? AND p.part >= ? ORDER BY p.rowid`
				)
				.iterate(name, from);
			for (const passage of rows) {
				length += passage.text.length;
				if (length > maxLength) break;
				passages.push(passage);
			}
			return passages;
		}
	};
}
