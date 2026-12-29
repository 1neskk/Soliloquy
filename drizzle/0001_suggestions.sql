CREATE TABLE IF NOT EXISTS suggestions (
	id INTEGER PRIMARY KEY CHECK (id = 1),
	prompts TEXT NOT NULL,
	attempted_at TEXT NOT NULL
);
