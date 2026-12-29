#!/usr/bin/env bash
set -euo pipefail

DATABASE_PATH="${DATABASE_PATH:-./data/chat.db}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"

if ! command -v sqlite3 >/dev/null 2>&1; then
	echo "error: sqlite3 is not installed" >&2
	exit 1
fi

if [ ! -f "$DATABASE_PATH" ]; then
	echo "error: database file not found: $DATABASE_PATH" >&2
	exit 1
fi

mkdir -p "$BACKUP_DIR"

timestamp="$(date +%Y%m%d-%H%M%S)"
backup_path="$BACKUP_DIR/chat-$timestamp.db"

sqlite3 "$DATABASE_PATH" ".backup '$backup_path'"

echo "$backup_path"
