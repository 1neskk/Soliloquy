<script lang="ts">
	import { onMount, tick } from "svelte";
	import { resolve } from "$app/paths";
	import Sidebar from "$lib/components/Sidebar.svelte";
	import Background from "$lib/components/Background.svelte";
	import ChatView from "$lib/components/ChatView.svelte";
	import Composer from "$lib/components/Composer.svelte";
	import ModelPicker from "$lib/components/ModelPicker.svelte";
	import type { Conversation, ConversationId, Message, ModelRef } from "$lib/domain/types";
	import type { DrawerMode, ModelGroup } from "$lib/chat/types";
	import { ChatSession, running } from "$lib/chat/session.svelte";

	let { data } = $props();

	/** The chat on screen. Others may still be streaming in `running`. */
	let session = $state(new ChatSession());
	let conversations: Conversation[] = $state([]);
	let modelGroups: ModelGroup[] = $state([]);
	let selectedModel: ModelRef | null = $state(null);
	let drawer: DrawerMode = $state("closed");
	let drawerError: string | null = $state(null);
	let prefill: string | null = $state(null);
	let isDark = $state(false);

	let scrollEl: HTMLElement | undefined = $state();
	let menuBtnEl: HTMLButtonElement | undefined = $state();
	let dockHeight = $state(0);

	const isEmpty = $derived(session.messages.length === 0 && !session.conversationId);

	const FALLBACK_SUGGESTIONS = [
		"Explain quantum entanglement in plain language",
		"What is the difference between TCP and UDP?",
		"Write a haiku about autumn leaves"
	];
	let suggestions: string[] = $state(FALLBACK_SUGGESTIONS);

	function closeDrawer(returnFocus = true) {
		drawer = "closed";
		drawerError = null;
		if (returnFocus) menuBtnEl?.focus();
	}

	let leaveTimer: ReturnType<typeof setTimeout> | undefined;
	/** The last move inside the window. */
	let pointer: PointerEvent | undefined;

	function peekDrawer(event: PointerEvent & { currentTarget: HTMLElement }) {
		// A tap also enters the button. It opens the drawer through click.
		if (event.pointerType === "touch") return;
		clearTimeout(leaveTimer);
		// So does a pointer that rests here when the scrim above it goes away. It must not reopen the drawer.
		const rested =
			pointer &&
			document.elementsFromPoint(pointer.clientX, pointer.clientY).includes(event.currentTarget);
		if (drawer === "closed" && !rested) drawer = "peek";
	}

	/** The delay forgives a pointer that cuts the corner between button and drawer. */
	function leaveDrawer() {
		clearTimeout(leaveTimer);
		leaveTimer = setTimeout(() => {
			if (drawer === "peek") closeDrawer(false);
		}, 250);
	}

	function effectiveDark(): boolean {
		const attr = document.documentElement.getAttribute("data-theme");
		if (attr === "dark") return true;
		if (attr === "light") return false;
		return window.matchMedia("(prefers-color-scheme: dark)").matches;
	}

	function toggleTheme() {
		const next = !effectiveDark();
		document.documentElement.setAttribute("data-theme", next ? "dark" : "light");
		try {
			localStorage.setItem("theme", next ? "dark" : "light");
		} catch {
			/* storage unavailable */
		}
		isDark = next;
	}

	async function refreshConversations() {
		try {
			const res = await fetch("/api/conversations");
			if (res.ok) {
				conversations = (await res.json()) as Conversation[];
			}
		} catch {
			/* list refresh is best-effort */
		}
	}

	async function loadSuggestions() {
		try {
			const res = await fetch("/api/suggestions");
			if (!res.ok) return;
			const stored = (await res.json()) as string[];
			suggestions = stored.length > 0 ? stored : FALLBACK_SUGGESTIONS;
		} catch {
			/* keep what is shown */
		}
	}

	onMount(async () => {
		isDark = effectiveDark();
		const [modelsRes, convRes] = await Promise.all([
			fetch("/api/models").catch(() => null),
			fetch("/api/conversations").catch(() => null),
			loadSuggestions()
		]);
		if (modelsRes?.ok) {
			modelGroups = (await modelsRes.json()) as ModelGroup[];
			const first = modelGroups[0];
			if (first?.models[0]) {
				selectedModel = { providerId: first.providerId, modelId: first.models[0].id };
			}
		}
		if (convRes?.ok) {
			conversations = (await convRes.json()) as Conversation[];
		}
	});

	async function selectConversation(id: ConversationId) {
		// Read before the fetch. A reply that ends meanwhile is complete here, not in the response.
		const live = running.get(id);
		try {
			const res = await fetch(`/api/conversations/${id}`);
			if (!res.ok) return;
			const data = (await res.json()) as { conversation: Conversation; messages: Message[] };
			session = live ?? new ChatSession(id, data.messages);
			const model = data.conversation.model;
			const available = modelGroups.some(
				(group) =>
					group.providerId === model.providerId &&
					group.models.some((entry) => entry.id === model.modelId)
			);
			if (available) selectedModel = model;
		} finally {
			closeDrawer();
		}
	}

	function newChat() {
		session = new ChatSession();
		void loadSuggestions();
		closeDrawer();
	}

	async function deleteConversation(conversation: Conversation): Promise<boolean> {
		drawerError = null;
		try {
			const res = await fetch(`/api/conversations/${conversation.id}`, { method: "DELETE" });
			// 404 means another tab already deleted it.
			if (!res.ok && res.status !== 404) throw new Error(`HTTP ${res.status}`);
		} catch (error) {
			const reason = error instanceof Error ? error.message : "request failed";
			drawerError = `Couldn't delete "${conversation.title}": ${reason}`;
			return false;
		}
		running.get(conversation.id)?.stop();
		conversations = conversations.filter((entry) => entry.id !== conversation.id);
		if (conversation.id === session.conversationId) session = new ChatSession();
		void loadSuggestions();
		return true;
	}

	async function renameConversation(conversation: Conversation, title: string): Promise<boolean> {
		drawerError = null;
		try {
			const res = await fetch(`/api/conversations/${conversation.id}`, {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ title })
			});
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			const renamed = (await res.json()) as Conversation;
			conversations = conversations.map((entry) => (entry.id === renamed.id ? renamed : entry));
			return true;
		} catch (error) {
			const reason = error instanceof Error ? error.message : "request failed";
			drawerError = `Couldn't rename "${conversation.title}": ${reason}`;
			return false;
		}
	}

	async function suggestTitle(
		conversation: Conversation,
		signal: AbortSignal
	): Promise<string | null> {
		drawerError = null;
		try {
			const res = await fetch(`/api/conversations/${conversation.id}/title`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ model: selectedModel }),
				signal
			});
			const body = (await res.json()) as { title?: string; error?: string };
			if (!body.title) throw new Error(body.error ?? `HTTP ${res.status}`);
			return body.title;
		} catch (error) {
			if (signal.aborted) return null;
			const reason = error instanceof Error ? error.message : "request failed";
			drawerError = `Couldn't suggest a title: ${reason}`;
			return null;
		}
	}

	function nearBottom(): boolean {
		if (!scrollEl) return true;
		return scrollEl.scrollHeight - scrollEl.scrollTop - scrollEl.clientHeight <= 120;
	}

	function scrollToBottom() {
		if (scrollEl) scrollEl.scrollTop = scrollEl.scrollHeight;
	}

	// A sent message or a different chat starts at the bottom.
	$effect(() => {
		void session.messages.length;
		scrollToBottom();
	});

	// Follow the reply as it grows, unless the reader scrolled up. This runs
	// before the DOM update, so it sees where the reader was.
	$effect.pre(() => {
		const last = session.messages.at(-1);
		void last?.content;
		last?.toolCalls.forEach((call) => void call.result);
		void last?.stats;
		if (nearBottom()) void tick().then(scrollToBottom);
	});

	async function send(content: string, appendUser = true) {
		if (!selectedModel) return;
		await session.send({
			content,
			model: selectedModel,
			appendUser,
			onCreated: (created) => (conversations = [created, ...conversations])
		});
		await refreshConversations();
	}

	function retry(message: Message) {
		const index = session.messages.indexOf(message);
		if (index < 0) return;
		// Drop the failed assistant message, resend the preceding user message.
		const userMessage = session.messages.slice(0, index).findLast((m) => m.role === "user");
		if (!userMessage) return;
		session.messages = session.messages.filter((m) => m !== message);
		void send(userMessage.content, false);
	}

	function handleSuggestion(text: string) {
		prefill = text;
	}
</script>

<svelte:window onpointermove={(event) => (pointer = event)} />
<svelte:document onpointerleave={() => (pointer = undefined)} />

<div class="app">
	<Background reading={!isEmpty || modelGroups.length === 0} />

	<header class="header">
		<!-- A sibling of the controls, because glass inside glass looks flat and the model menu is glass. -->
		<div class="bar glass"></div>
		<div class="tools flow">
			<button
				bind:this={menuBtnEl}
				class="tool drop"
				aria-label="Open conversation history"
				onpointerenter={peekDrawer}
				onpointerleave={leaveDrawer}
				onclick={() => (drawer = "open")}
			>
				<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg>
			</button>
			<ModelPicker
				groups={modelGroups}
				selected={selectedModel}
				onSelect={(model) => (selectedModel = model)}
			/>
		</div>
		<div class="tools flow">
			<button class="tool drop swap" aria-label={isDark ? "Switch to light theme" : "Switch to dark theme"} onclick={toggleTheme}>
				<svg class="sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>
				<svg class="moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8Z"/></svg>
			</button>
			<a class="tool drop" href={resolve("/settings")} aria-label="Settings">
				<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1-1.55 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09a1.7 1.7 0 0 0 1.55-1 1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34h.09a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.55 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87 1.7 1.7 0 0 0 1.55 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.55 1Z"/></svg>
			</a>
		</div>
	</header>

	<main bind:this={scrollEl} class="scroll" style:--dock-height="{dockHeight}px">
		<div class="column">
			{#if modelGroups.length === 0}
				<p class="no-models">No providers available. Add one in Settings.</p>
			{:else if isEmpty}
				<div class="empty">
					<h1 class="condense">What can I help with?</h1>
					<div class="suggestions">
						{#each suggestions as suggestion, index (suggestion)}
							<button
								class="suggestion glass condense"
								style:--i={index + 1}
								onclick={() => handleSuggestion(suggestion)}
							>
								{suggestion}
							</button>
						{/each}
					</div>
				</div>
			{:else}
				<ChatView messages={session.messages} groups={modelGroups} onRetry={retry} />
			{/if}
		</div>
	</main>

	<div bind:clientHeight={dockHeight} class="dock">
		<Composer
			streaming={session.streaming}
			disabled={!selectedModel}
			webSearch={data.webSearch}
			bind:web={session.web}
			{prefill}
			onSend={(content) => void send(content)}
			onStop={() => session.stop()}
			onPrefillConsumed={() => (prefill = null)}
		/>
	</div>

	<Sidebar
		mode={drawer}
		{conversations}
		activeId={session.conversationId}
		error={drawerError}
		titleModelId={selectedModel?.modelId ?? null}
		onSelect={selectConversation}
		onDelete={deleteConversation}
		onRename={renameConversation}
		onSuggestTitle={suggestTitle}
		onNewChat={newChat}
		onPin={() => (drawer = "open")}
		onPointerEnter={() => clearTimeout(leaveTimer)}
		onPointerLeave={leaveDrawer}
		onClose={() => closeDrawer()}
	/>
</div>

<style>
	.app {
		position: relative;
		height: 100dvh;
	}

	/* The chrome floats over the scroller, so messages pass under the glass. */
	.scroll {
		height: 100%;
		overflow-y: auto;
		scrollbar-width: thin;
		scrollbar-gutter: stable both-edges;
		padding: 72px 0 var(--dock-height);
		scroll-padding: 80px 0 var(--dock-height);
	}

	.header,
	.dock {
		position: absolute;
		z-index: 10;
		pointer-events: none;
	}

	.header > :global(:not(.bar)),
	.dock > :global(*) {
		pointer-events: auto;
	}

	.header {
		/* The controls sit on the bar but outside .glass, so they need its tint here. */
		--surface-2: color-mix(in srgb, var(--text-1) 9%, transparent);

		top: calc(12px + env(safe-area-inset-top, 0px));
		inset-inline: 12px;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 4px;
		height: 52px;
		padding: 0 6px;
	}

	.bar {
		position: absolute;
		inset: 0;
		z-index: -1;
		border-radius: 999px;
	}

	.dock {
		bottom: 0;
		inset-inline: 0;
		max-width: 720px;
		margin: 0 auto;
		padding-inline: 8px;
		padding-bottom: calc(20px + env(safe-area-inset-bottom, 0px));
	}

	.tool {
		--give: 0.86;

		display: grid;
		place-content: center;
		flex: none;
		width: 40px;
		height: 40px;
		border-radius: 999px;
		color: inherit;
		text-decoration: none;
	}

	/* The sun sets as the moon rises. CSS picks the icon, so the first paint has the right one. */
	.sun,
	.moon {
		--shown: var(--dark);
		--turn: -90deg;
	}

	.moon {
		--shown: calc(1 - var(--dark));
	}

	.tool svg {
		width: 18px;
		height: 18px;
	}

	.tools {
		display: flex;
		gap: 4px;
		min-width: 0;
	}

	.column {
		min-height: 100%;
		max-width: 720px;
		margin: 0 auto;
		padding: 32px 24px;
		display: flex;
		flex-direction: column;
	}

	.empty {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 28px;
		text-align: center;
		flex: 1;
	}

	.empty h1 {
		font-size: 30px;
		font-weight: 600;
		letter-spacing: -0.02em;
	}

	.suggestions {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 10px;
		max-width: 600px;
	}

	.suggestion {
		padding: 10px 18px;
		border-radius: 999px;
		font-size: 14px;
		font-weight: 500;
	}

	.no-models {
		text-align: center;
		color: var(--text-2);
		padding: 48px 0;
	}

	@media (max-width: 640px) {
		.column {
			padding-inline: 16px;
		}
	}
</style>
