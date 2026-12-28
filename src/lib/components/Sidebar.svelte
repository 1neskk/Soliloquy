<script lang="ts">
	import { onMount, tick } from "svelte";
	import { resolve } from "$app/paths";
	import { running } from "$lib/chat/session.svelte";
	import type { DrawerMode } from "$lib/chat/types";
	import { linger } from "$lib/linger";
	import ConfirmDialog from "$lib/components/ConfirmDialog.svelte";
	import RenameForm from "$lib/components/RenameForm.svelte";
	import type { Conversation, ConversationId } from "$lib/domain/types";

	interface Props {
		mode: DrawerMode;
		conversations: Conversation[];
		activeId: ConversationId | null;
		error: string | null;
		/** The model that suggests titles. */
		titleModelId: string | null;
		onSelect: (id: ConversationId) => void;
		onDelete: (conversation: Conversation) => Promise<boolean>;
		onRename: (conversation: Conversation, title: string) => Promise<boolean>;
		onSuggestTitle: (conversation: Conversation, signal: AbortSignal) => Promise<string | null>;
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
		titleModelId,
		onSelect,
		onDelete,
		onRename,
		onSuggestTitle,
		onNewChat,
		onPin,
		onPointerEnter,
		onPointerLeave,
		onClose
	}: Props = $props();

	let drawerEl: HTMLElement | undefined = $state();
	let confirmDialog: ConfirmDialog;
	let renamingId: ConversationId | null = $state(null);
	/** See .rehearsal in app.css. */
	let rehearsing = $state(false);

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
				drawerEl.querySelectorAll<HTMLElement>('button, input, a[href], [tabindex]:not([tabindex="-1"])')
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

	function startRename(conversation: Conversation) {
		onPin();
		renamingId = conversation.id;
	}

	async function endRename(conversation: Conversation) {
		renamingId = null;
		await tick();
		drawerEl?.querySelector<HTMLElement>(`[data-rename="${conversation.id}"]`)?.focus();
	}

	async function handleDelete(conversation: Conversation, button: HTMLElement) {
		onPin();
		const confirmed = await confirmDialog.ask(
			{
				title: "Delete chat?",
				text: `"${conversation.title}" will be deleted. This can't be undone.`,
				action: "Delete"
			},
			button
		);
		if (!confirmed) return;
		// The focused delete button leaves the page with its row.
		if (await onDelete(conversation)) focusFirst();
	}

	onMount(() => {
		// Late enough for the page to have settled and the list to be there.
		const start = setTimeout(() => (rehearsing = mode === "closed"), 1500);
		const end = setTimeout(() => (rehearsing = false), 2100);
		return () => {
			clearTimeout(start);
			clearTimeout(end);
		};
	});

	$effect(() => {
		if (mode === "closed") renamingId = null;
		else rehearsing = false;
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
	class={["drawer glass pour", { rehearsal: rehearsing }]}
	role="dialog"
	tabindex="-1"
	aria-modal={mode === "open"}
	aria-label="Conversation history"
	aria-hidden={mode === "closed"}
	inert={mode === "closed"}
	onpointerenter={onPointerEnter}
	onpointerleave={onPointerLeave}
>
	<div class="gap"></div>
	<button class="new-chat" onclick={onNewChat}>
		<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>
		New chat
	</button>
	{#if error}
		<p class="error condense" role="alert">{error}</p>
	{/if}
	<nav class="conv-list flow" aria-label="Conversations">
		{#each conversations as conversation (conversation.id)}
			<div class={["conv-row drop", { current: conversation.id === activeId }]} out:linger>
				{#if renamingId === conversation.id}
					<RenameForm
						title={conversation.title}
						modelId={titleModelId}
						onSave={(title) => onRename(conversation, title)}
						onSuggest={(signal) => onSuggestTitle(conversation, signal)}
						onDone={() => void endRename(conversation)}
					/>
				{:else}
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
						class="icon-btn"
						aria-label="Rename {conversation.title}"
						data-rename={conversation.id}
						onclick={() => startRename(conversation)}
					>
						<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4"/></svg>
					</button>
					<button
						class="icon-btn delete"
						aria-label="Delete {conversation.title}"
						onclick={(event) => void handleDelete(conversation, event.currentTarget)}
					>
						<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>
					</button>
				{/if}
			</div>
		{/each}
	</nav>
	<footer class="flow">
		<a class="settings-link drop" href={resolve("/settings")}>
			<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1-1.55 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09a1.7 1.7 0 0 0 1.55-1 1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34h.09a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.55 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87 1.7 1.7 0 0 0 1.55 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.55 1Z"/></svg>
			Settings
		</a>
	</footer>
</div>

<!-- Outside the drawer, because glass inside glass looks flat. -->
<ConfirmDialog bind:this={confirmDialog} />

<style>
	.scrim {
		position: fixed;
		inset: 0;
		background: var(--scrim);
		opacity: 0;
		pointer-events: none;
		z-index: 30;
		transition: opacity var(--settle);
	}

	.scrim.show {
		opacity: 1;
		pointer-events: auto;
	}

	.drawer {
		/* The middle of the menu button. */
		--from: 26px -34px;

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
	}

	/* Counts the gap around the panel as inside it, so the way there does not close it. */
	.gap {
		position: absolute;
		inset: -12px;
		z-index: -1;
	}

	.new-chat {
		--give: 0.975;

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
		--drop-radius: 14px;
		--drop-give: 0.985;
		/* No bounce: it would push the end of the list and make it scroll. */
		--flow: var(--settle);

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
		height: 61px;
		border-radius: 14px;
		transition:
			height var(--settle),
			margin var(--settle),
			opacity 160ms ease-out,
			scale var(--settle),
			filter 160ms ease-out;
	}

	.conv-row.current {
		background: var(--surface-2);
	}

	/* A deleted chat evaporates and the rows below move up. The margin takes back the gap. */
	.conv-row:global([inert]) {
		height: 0;
		margin-bottom: -2px;
		opacity: 0;
		scale: 0.9;
		filter: blur(8px);
	}

	.conv-item {
		--give: 0.985;

		flex: 1;
		min-width: 0;
		text-align: left;
		padding: 10px 12px;
	}

	.conv-row .icon-btn {
		flex: none;
	}

	.delete {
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
		--drop-radius: 14px;
		--drop-give: 0.975;

		margin-top: auto;
		border-top: 1px solid var(--hairline);
		padding-top: 8px;
	}

	.settings-link {
		--give: 0.975;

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

	.settings-link svg {
		width: 16px;
		height: 16px;
	}
</style>
