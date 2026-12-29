# Why
Chats could be created but never removed. PR-7 lets you delete an existing chat from the drawer. No git remote is configured, so this body is the PR record and nothing was pushed.

## What changed
- API: `DELETE /api/conversations/[id]` answers 204, or 404 when the
  conversation does not exist.
- Storage: `conversations.delete` removes the messages and the conversation
  in one transaction.
- UI: each drawer row has a delete button. It asks for confirmation, keeps
  the drawer open, and moves focus to **New chat**. If the deleted chat is
  open, the page returns to the empty state. A failed delete keeps the row
  and shows the reason in the drawer.

## Scope
One chat at a time. No undo, no bulk delete.

## Tradeoffs
- The transaction deletes messages itself. `ON DELETE CASCADE` would need a
  migration that rebuilds the `messages` table.
- A delete is allowed during a run. The run finishes without error and its
  final writes match no rows. The page deletes first and stops its own
  stream second, so the list refresh after the stream cannot bring the chat
  back.
- The page treats 404 as success, because another tab already deleted the
  chat.
- Confirmation uses `window.confirm`, as provider deletion in settings does.

## Blast Radius
The drawer row is now a container with two buttons instead of one button. Existing endpoints and the schema are unchanged.

## Verification
From a clean checkout of this branch: `pnpm test` 87/87 with 3 new API
tests, `pnpm check` 0 errors, `pnpm lint` clean, `pnpm build` ok. A headless
Chrome run against the production build passed 10/10 checks: cancel,
keyboard delete, focus, already deleted elsewhere, offline failure, delete
of another chat during a stream, delete of the streaming chat, and a new
chat afterwards.
