<script lang="ts">
	import { resolve } from "$app/paths";
	import { running } from "$lib/chat/session.svelte";
	import type { DrawerMode } from "$lib/chat/types";
	import type { Conversation, ConversationId } from "$lib/domain/types";

	interface Props {
		mode: DrawerMode;
		conversations: Conversation[];
		activeId: ConversationId | null;
		error: string | null;
		onSelect: (id: ConversationId) => void;
		onDelete: (conversation: Conversation) => Promise<boolean>;
		onNewChat: () => void;
		/** The user started something a stray pointer must not close. */
		onPin: () => void;
		onPointerEnter: () => void;
		onPointerLeave: () => void;
		onClose: () => void;
	}

	let {
		mode,
		conversations,
		activeId,
		error,
		onSelect,
		onDelete,
		onNewChat,
		onPin,
		onPointerEnter,
		onPointerLeave,
		onClose
	}: Props = $props();

	let drawerEl: HTMLElement | undefined = $state();

	function relativeTime(iso: string): string {
		const date = new Date(iso);
		const now = new Date();
		const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
		const diffDays = Math.round((dayStart(now) - dayStart(date)) / 86_400_000);
		if (diffDays === 0) return "Today";
		if (diffDays === 1) return "Yesterday";
		return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
	}

	function handleKeydown(event: KeyboardEvent) {
		if (mode === "closed") return;
		if (event.key === "Escape") {
			event.preventDefault();
			onClose();
			return;
		}
		if (event.key === "Tab" && mode === "open" && drawerEl) {
			const focusable = Array.from(
				drawerEl.querySelectorAll<HTMLElement>('button, a[href], [tabindex]:not([tabindex="-1"])')
			).filter((el) => !el.hasAttribute("disabled"));
			if (focusable.length === 0) return;
			const first = focusable[0];
			const last = focusable[focusable.length - 1];
			if (event.shiftKey && document.activeElement === first) {
				event.preventDefault();
				last.focus();
			} else if (!event.shiftKey && document.activeElement === last) {
				event.preventDefault();
				first.focus();
			}
		}
	}

	function focusFirst() {
		drawerEl?.querySelector<HTMLElement>("button")?.focus();
	}

	async function handleDelete(conversation: Conversation) {
		onPin();
		// The focused delete button leaves the page with its row.
		if (await onDelete(conversation)) focusFirst();
	}

	$effect(() => {
		if (mode === "open" && !drawerEl?.contains(document.activeElement)) focusFirst();
	});
</script>

<svelte:window onkeydown={handleKeydown} />

<div
	class="scrim {mode === 'open' ? 'show' : ''}"
	aria-hidden={mode !== "open"}
	onclick={() => onClose()}
></div>

<div
	bind:this={drawerEl}
	class="drawer glass {mode === 'closed' ? '' : 'open'}"
	role="dialog"
	tabindex="-1"
	aria-modal={mode === "open"}
	aria-label="Conversation history"
	aria-hidden={mode === "closed"}
	inert={mode === "closed"}
	onpointerenter={onPointerEnter}
	onpointerleave={onPointerLeave}
>
	<button class="new-chat" onclick={onNewChat}>
		<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>
		New chat
	</button>
	{#if error}
		<p class="error" role="alert">{error}</p>
	{/if}
	<nav class="conv-list" aria-label="Conversations">
		{#each conversations as conversation (conversation.id)}
			<div class="conv-row {conversation.id === activeId ? 'active' : ''}">
				<button
					class="conv-item"
					aria-current={conversation.id === activeId ? "true" : undefined}
					onclick={() => onSelect(conversation.id)}
				>
					<div class="title">{conversation.title}</div>
					<div class="when">
						{running.has(conversation.id) ? "Generating…" : relativeTime(conversation.updatedAt)}
					</div>
				</button>
				<button
					class="icon-btn delete"
					aria-label="Delete {conversation.title}"
					onclick={() => void handleDelete(conversation)}
				>
					<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>
				</button>
			</div>
		{/each}
	</nav>
	<footer>
		<a class="settings-link" href={resolve("/settings")}>
			<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1-1.55 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09a1.7 1.7 0 0 0 1.55-1 1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34h.09a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.55 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87 1.7 1.7 0 0 0 1.55 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.55 1Z"/></svg>
			Settings
		</a>
	</footer>
</div>

<style>
	.scrim {
		position: fixed;
		inset: 0;
		background: var(--scrim);
		opacity: 0;
		pointer-events: none;
		z-index: 30;
		transition: opacity 180ms ease;
	}

	.scrim.show {
		opacity: 1;
		pointer-events: auto;
	}

	.drawer {
		position: fixed;
		/* Below the header, so the menu button stays under the pointer that opened it. */
		top: calc(72px + env(safe-area-inset-top, 0px));
		left: calc(12px + env(safe-area-inset-left, 0px));
		bottom: calc(12px + env(safe-area-inset-bottom, 0px));
		z-index: 40;
		width: min(312px, 85vw);
		padding: 14px;
		border-radius: 28px;
		display: flex;
		flex-direction: column;
		gap: 12px;
		transform: translateX(calc(-100% - 48px));
		transition: transform 180ms ease-out;
	}

	.drawer.open {
		transform: none;
	}

	/* Counts the gap around the panel as inside it, so the way there does not close it. */
	.drawer::after {
		content: "";
		position: absolute;
		inset: -12px;
		z-index: -1;
	}

	.new-chat {
		display: flex;
		align-items: center;
		gap: 8px;
		flex: none;
		height: 44px;
		padding: 0 16px;
		border-radius: 14px;
		background: var(--invert-bg);
		color: var(--invert-fg);
		font-weight: 500;
		font-size: 14px;
	}

	.new-chat svg {
		width: 16px;
		height: 16px;
	}

	.conv-list {
		display: flex;
		flex-direction: column;
		gap: 2px;
		overflow-y: auto;
		min-height: 0;
	}

	.error {
		margin: 0;
		padding: 0 12px;
		font-size: 13px;
		overflow-wrap: anywhere;
	}

	.conv-row {
		display: flex;
		align-items: center;
		flex: none;
		border-radius: 14px;
		transition: background 150ms ease;
	}

	.conv-row:hover {
		background: var(--surface-2);
	}

	.conv-row.active {
		background: var(--surface-2);
	}

	.conv-item {
		flex: 1;
		min-width: 0;
		text-align: left;
		padding: 10px 12px;
	}

	.delete {
		flex: none;
		margin-right: 8px;
	}

	.conv-item .title {
		font-size: 14px;
		font-weight: 500;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.conv-item .when {
		font-size: 12px;
		color: var(--text-3);
		margin-top: 2px;
	}

	.drawer footer {
		margin-top: auto;
		border-top: 1px solid var(--hairline);
		padding-top: 8px;
	}

	.settings-link {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 10px 12px;
		border-radius: 14px;
		font-size: 14px;
		font-weight: 500;
		width: 100%;
		text-align: left;
		color: inherit;
		text-decoration: none;
	}

	.settings-link:hover {
		background: var(--surface-2);
	}

	.settings-link svg {
		width: 16px;
		height: 16px;
	}
</style>
