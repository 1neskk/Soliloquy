ALTER TABLE providers ADD COLUMN reads_documents INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS documents (
	name TEXT PRIMARY KEY,
	size INTEGER NOT NULL,
	parts INTEGER NOT NULL,
	created_at TEXT NOT NULL
);

-- The only copy of the text. The uploaded file is not kept.
CREATE VIRTUAL TABLE IF NOT EXISTS passages USING fts5(
	document,
	content,
	part UNINDEXED,
	tokenize = 'porter unicode61 remove_diacritics 2'
);
