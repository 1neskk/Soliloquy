<script lang="ts">
	import { highlightCodeBlocks } from "$lib/chat/highlight";
	import { renderMarkdown } from "$lib/chat/markdown";
	import { contextLengthOf } from "$lib/chat/models";
	import { segments, type Segment } from "$lib/chat/segments";
	import { describeStats } from "$lib/chat/stats";
	import type { ModelGroup } from "$lib/chat/types";
	import ToolCalls from "$lib/components/ToolCalls.svelte";
	import type { Message } from "$lib/domain/types";

	interface Props {
		messages: Message[];
		groups: ModelGroup[];
		onRetry: (message: Message) => void;
	}

	let { messages, groups, onRetry }: Props = $props();

	let containerEl: HTMLElement | undefined = $state();

	/** Only the newest reading describes the KV cache now. */
	const latestStatsId = $derived(messages.findLast((m) => m.stats)?.id);

	$effect(() => {
		// Track message contents so the effect re-runs as tokens arrive.
		const snapshot = messages.map((m) => m.content).join("\u0000");
		void snapshot;
		const root = containerEl;
		if (!root) return;
		void highlightCodeBlocks(root);
	});

	function labelFor(message: Message): string {
		if (message.role === "user") return "You";
		return message.model?.modelId ?? "Assistant";
	}

	/** The model has nothing on screen that moves: no text at the end, and no call that runs. */
	function isThinking(message: Message, parts: Segment[]): boolean {
		if (message.status !== "streaming") return false;
		const last = parts.at(-1);
		return !last || (last.type === "calls" && last.calls.every((call) => call.result));
	}

	async function copyText(text: string) {
		try {
			await navigator.clipboard.writeText(text);
		} catch {
			/* clipboard unavailable */
		}
	}

	function onContainerClick(event: MouseEvent) {
		const target = event.target as HTMLElement;
		const codeBtn = target.closest<HTMLElement>("[data-code]");
		if (codeBtn) {
			const code = codeBtn.dataset.code;
			if (code !== undefined) copyText(code);
			return;
		}
		const msgBtn = target.closest<HTMLElement>("[data-copy-message]");
		if (msgBtn) {
			const content = msgBtn.dataset.copyMessage;
			if (content !== undefined) copyText(content);
		}
	}
</script>

<!-- Delegation only: every click target inside is a real <button>. -->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div bind:this={containerEl} class="messages" onclick={onContainerClick}>
	{#each messages as message (message.id)}
		{const parts = $derived(segments(message))}
		<section class="message" aria-label={labelFor(message)}>
			<header class="msg-header">
				<span class="role">{labelFor(message)}</span>
				<button
					class="copy-btn"
					aria-label="Copy message"
					data-copy-message={message.content}
				>
					<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
				</button>
			</header>
			{#each parts as part, index (index)}
				{#if part.type === "calls"}
					<ToolCalls calls={part.calls} streaming={message.status === "streaming"} />
				{:else}
					<!-- eslint-disable-next-line svelte/no-at-html-tags -- renderMarkdown output is DOMPurify-sanitized -->
					<div class="message-body">{@html renderMarkdown(part.text)}</div>
				{/if}
			{/each}
			{#if isThinking(message, parts)}
				<div class="thinking">Thinking…</div>
			{/if}
			{#if message.status === "streaming"}
				<span class="caret" aria-hidden="true"></span>
			{/if}
			{#if message.status === "aborted"}
				<div class="stopped">Stopped</div>
			{/if}
			{#if message.status === "error"}
				<div class="error-notice" role="alert">
					<span>Something went wrong. Your partial reply is kept above.</span>
					<button class="retry-btn" onclick={() => onRetry(message)}>Retry</button>
				</div>
			{/if}
			{#if message.stats}
				<div class="stats">
					{describeStats(
						message.stats,
						message.id === latestStatsId
							? { limit: contextLengthOf(groups, message.model) }
							: undefined
					)}
				</div>
			{/if}
		</section>
	{/each}
</div>

<style>
	.messages {
		display: flex;
		flex-direction: column;
		gap: 28px;
	}

	.message {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.msg-header {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.role {
		font-size: 12px;
		font-weight: 600;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--text-3);
	}

	.copy-btn {
		--give: 0.8;

		opacity: 0;
		scale: 0.7;
		padding: 4px;
		border-radius: 6px;
		color: var(--text-3);
	}

	.message:hover .copy-btn:not(:active),
	.copy-btn:focus-visible:not(:active) {
		scale: 1;
	}

	.message:hover .copy-btn,
	.copy-btn:focus-visible {
		opacity: 1;
	}

	.copy-btn svg {
		width: 14px;
		height: 14px;
	}

	.stats {
		font-size: 12px;
		color: var(--text-3);
	}

	.error-notice {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 10px 14px;
		border: 1px solid var(--hairline);
		border-radius: 12px;
		background: var(--surface-2);
		font-size: 14px;
	}

	.retry-btn {
		font-weight: 600;
		text-decoration: underline;
		text-underline-offset: 2px;
	}
</style>
