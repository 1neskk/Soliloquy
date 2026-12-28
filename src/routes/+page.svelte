<script lang="ts">
	import { onMount, tick } from "svelte";
	import { resolve } from "$app/paths";
	import Sidebar from "$lib/components/Sidebar.svelte";
	import ChatView from "$lib/components/ChatView.svelte";
	import Composer from "$lib/components/Composer.svelte";
	import ModelPicker from "$lib/components/ModelPicker.svelte";
	import {
		asMessageId,
		type Conversation,
		type ConversationId,
		type Message,
		type ModelRef
	} from "$lib/domain/types";
	import type { ModelGroup } from "$lib/chat/types";
	import { readStreamEvents } from "$lib/chat/stream";

	type ChatPhase =
		| { phase: "idle" }
		| { phase: "streaming"; abort: AbortController }
		| { phase: "error"; message: string };

	let phase = $state<ChatPhase>({ phase: "idle" });
	let messages: Message[] = $state([]);
	let conversations: Conversation[] = $state([]);
	let modelGroups: ModelGroup[] = $state([]);
	let selectedModel: ModelRef | null = $state(null);
	let activeConversationId: ConversationId | null = $state(null);
	let drawerOpen = $state(false);
	let deleteError: string | null = $state(null);
	let prefill: string | null = $state(null);
	let isDark = $state(false);

	let scrollEl: HTMLElement | undefined = $state();
	let menuBtnEl: HTMLButtonElement | undefined = $state();
	let dockHeight = $state(0);

	const streaming = $derived(phase.phase === "streaming");
	const isEmpty = $derived(messages.length === 0 && !activeConversationId);

	const suggestions = [
		"Explain quantum entanglement in plain language",
		"What is the difference between TCP and UDP?",
		"Write a haiku about autumn leaves"
	];

	function closeDrawer(returnFocus = true) {
		drawerOpen = false;
		deleteError = null;
		if (returnFocus) menuBtnEl?.focus();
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

	onMount(async () => {
		isDark = effectiveDark();
		const [modelsRes, convRes] = await Promise.all([
			fetch("/api/models").catch(() => null),
			fetch("/api/conversations").catch(() => null)
		]);
		if (modelsRes?.ok) {
			modelGroups = (await modelsRes.json()) as ModelGroup[];
			const first = modelGroups[0];
			if (first?.models[0]) {
				selectedModel = { providerId: first.providerId, modelId: first.models[0] };
			}
		}
		if (convRes?.ok) {
			conversations = (await convRes.json()) as Conversation[];
		}
	});

	function cancelStream() {
		if (phase.phase === "streaming") {
			phase.abort.abort();
			phase = { phase: "idle" };
		}
	}

	async function selectConversation(id: ConversationId) {
		cancelStream();
		try {
			const res = await fetch(`/api/conversations/${id}`);
			if (!res.ok) return;
			const data = (await res.json()) as { conversation: Conversation; messages: Message[] };
			activeConversationId = data.conversation.id;
			messages = data.messages;
			const model = data.conversation.model;
			const available = modelGroups.some(
				(group) =>
					group.providerId === model.providerId && group.models.includes(model.modelId)
			);
			if (available) selectedModel = model;
			await tick();
			if (scrollEl) scrollEl.scrollTop = scrollEl.scrollHeight;
		} finally {
			closeDrawer();
		}
	}

	function resetChat() {
		cancelStream();
		activeConversationId = null;
		messages = [];
	}

	function newChat() {
		resetChat();
		closeDrawer();
	}

	async function deleteConversation(conversation: Conversation): Promise<boolean> {
		if (!window.confirm(`Delete "${conversation.title}"? This can't be undone.`)) return false;
		deleteError = null;
		try {
			const res = await fetch(`/api/conversations/${conversation.id}`, { method: "DELETE" });
			// 404 means another tab already deleted it.
			if (!res.ok && res.status !== 404) throw new Error(`HTTP ${res.status}`);
		} catch (error) {
			const reason = error instanceof Error ? error.message : "request failed";
			deleteError = `Couldn't delete "${conversation.title}": ${reason}`;
			return false;
		}
		conversations = conversations.filter((entry) => entry.id !== conversation.id);
		if (conversation.id === activeConversationId) resetChat();
		return true;
	}

	function nearBottom(): boolean {
		if (!scrollEl) return true;
		return scrollEl.scrollHeight - scrollEl.scrollTop - scrollEl.clientHeight <= 120;
	}

	function scrollToBottom() {
		if (scrollEl) scrollEl.scrollTop = scrollEl.scrollHeight;
	}

	async function send(content: string, appendUser = true) {
		if (phase.phase === "streaming" || !selectedModel) return;
		const model = selectedModel;
		const abort = new AbortController();
		phase = { phase: "streaming", abort };

		let conversationId = activeConversationId;
		if (!conversationId) {
			try {
				const res = await fetch("/api/conversations", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ model, title: content.slice(0, 40) })
				});
				if (!res.ok) throw new Error(`HTTP ${res.status}`);
				const created = (await res.json()) as Conversation;
				conversationId = created.id;
				activeConversationId = conversationId;
			} catch (error) {
				phase = { phase: "error", message: error instanceof Error ? error.message : "Failed to create conversation" };
				return;
			}
		}

		const now = new Date().toISOString();
		if (appendUser) {
			messages.push({
				id: asMessageId(crypto.randomUUID()),
				conversationId,
				role: "user",
				content,
				model,
				status: "complete",
				createdAt: now
			});
		}
		messages.push({
			id: asMessageId(crypto.randomUUID()),
			conversationId,
			role: "assistant",
			content: "",
			model,
			status: "streaming",
			createdAt: now
		});
		// Access through the $state proxy so mutations stay reactive.
		const placeholder = messages[messages.length - 1];
		await tick();
		scrollToBottom();

		let finished = false;
		try {
			const res = await fetch(`/api/conversations/${conversationId}/messages`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ content, model }),
				signal: abort.signal
			});
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			for await (const event of readStreamEvents(res, abort.signal)) {
				if (event.type === "token") {
					const shouldScroll = nearBottom();
					placeholder.content += event.text;
					if (shouldScroll) {
						await tick();
						scrollToBottom();
					}
				} else if (event.type === "done") {
					finished = true;
					placeholder.status = "complete";
				} else if (event.type === "error") {
					finished = true;
					placeholder.status = "error";
					phase = { phase: "error", message: event.message };
				}
			}
			if (!finished) {
				if (abort.signal.aborted) {
					placeholder.status = "aborted";
				} else {
					placeholder.status = "complete";
				}
			}
		} catch (error) {
			if (abort.signal.aborted) {
				placeholder.status = "aborted";
			} else {
				placeholder.status = "error";
				phase = { phase: "error", message: error instanceof Error ? error.message : "Stream failed" };
			}
		}

		if (phase.phase === "streaming") {
			phase = { phase: "idle" };
		}
		await refreshConversations();
	}

	function retry(message: Message) {
		const index = messages.indexOf(message);
		if (index < 0) return;
		// Drop the failed assistant message, resend the preceding user message.
		const userMessage = [...messages.slice(0, index)].reverse().find((m) => m.role === "user");
		if (!userMessage) return;
		messages = messages.filter((m) => m !== message);
		void send(userMessage.content, false);
	}

	function stop() {
		if (phase.phase === "streaming") {
			phase.abort.abort();
		}
	}

	function handleSuggestion(text: string) {
		prefill = text;
	}
</script>

<div class="app">
	<header class="header">
		<button
			bind:this={menuBtnEl}
			class="icon-pill glass"
			aria-label="Open conversation history"
			onclick={() => (drawerOpen = true)}
		>
			<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg>
		</button>
		<ModelPicker
			groups={modelGroups}
			selected={selectedModel}
			onSelect={(model) => (selectedModel = model)}
		/>
		<div class="tools glass">
			<button class="tool" aria-label={isDark ? "Switch to light theme" : "Switch to dark theme"} onclick={toggleTheme}>
				{#if isDark}
					<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>
				{:else}
					<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8Z"/></svg>
				{/if}
			</button>
			<a class="tool" href={resolve("/settings")} aria-label="Settings">
				<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1-1.55 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09a1.7 1.7 0 0 0 1.55-1 1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34h.09a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.55 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87 1.7 1.7 0 0 0 1.55 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.55 1Z"/></svg>
			</a>
		</div>
	</header>

	<main bind:this={scrollEl} class="scroll {isEmpty ? '' : 'reading'}" style:--dock-height="{dockHeight}px">
		<div class="column">
			{#if modelGroups.length === 0}
				<p class="no-models">No providers available. Add one in Settings.</p>
			{:else if isEmpty}
				<div class="empty">
					<h1>What can I help with?</h1>
					<div class="suggestions">
						{#each suggestions as suggestion (suggestion)}
							<button class="suggestion glass" onclick={() => handleSuggestion(suggestion)}>
								{suggestion}
							</button>
						{/each}
					</div>
				</div>
			{:else}
				<ChatView {messages} onRetry={retry} />
			{/if}
		</div>
	</main>

	<div bind:clientHeight={dockHeight} class="dock">
		<Composer
			streaming={streaming}
			disabled={!selectedModel}
			{prefill}
			onSend={(content) => void send(content)}
			onStop={stop}
			onPrefillConsumed={() => (prefill = null)}
		/>
	</div>

	<Sidebar
		open={drawerOpen}
		{conversations}
		activeId={activeConversationId}
		error={deleteError}
		onSelect={selectConversation}
		onDelete={deleteConversation}
		onNewChat={newChat}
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
		padding: 64px 0 var(--dock-height);
		scroll-padding: 72px 0 var(--dock-height);
	}

	.header,
	.dock {
		position: absolute;
		inset-inline: 0;
		z-index: 10;
		max-width: 720px;
		margin: 0 auto;
		padding-inline: 8px;
		pointer-events: none;
	}

	.header > :global(*),
	.dock > :global(*) {
		pointer-events: auto;
	}

	.header {
		top: 16px;
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.dock {
		bottom: 0;
		padding-bottom: calc(20px + env(safe-area-inset-bottom, 0px));
	}

	.icon-pill,
	.tool {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 40px;
		height: 40px;
		border-radius: 999px;
		flex: none;
		color: inherit;
		text-decoration: none;
	}

	.icon-pill svg,
	.tool svg {
		width: 18px;
		height: 18px;
	}

	.tools {
		display: flex;
		margin-left: auto;
		border-radius: 999px;
	}

	.tool {
		height: 38px;
		transition: background 150ms ease;
	}

	.tool:hover {
		background: var(--surface-2);
	}

	.column {
		min-height: 100%;
		max-width: 720px;
		margin: 0 auto;
		padding: 32px 24px;
		display: flex;
		flex-direction: column;
	}

	/* Messages sit on solid canvas that feathers into the ambient light. */
	.reading {
		background: linear-gradient(
			to right,
			transparent calc(50% - 520px),
			var(--bg) calc(50% - 370px),
			var(--bg) calc(50% + 370px),
			transparent calc(50% + 520px)
		);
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
