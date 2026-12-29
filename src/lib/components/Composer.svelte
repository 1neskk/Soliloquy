<script lang="ts">
	interface Props {
		streaming: boolean;
		disabled?: boolean;
		prefill?: string | null;
		onSend: (content: string) => void;
		onStop: () => void;
		onPrefillConsumed?: () => void;
	}

	let { streaming, disabled = false, prefill = null, onSend, onStop, onPrefillConsumed }: Props = $props();

	let value = $state("");
	let textareaEl: HTMLTextAreaElement | undefined = $state();

	function grow() {
		if (!textareaEl) return;
		textareaEl.style.height = "auto";
		textareaEl.style.height = `${Math.min(textareaEl.scrollHeight, 160)}px`;
	}

	$effect(() => {
		void value;
		grow();
	});

	$effect(() => {
		if (prefill) {
			value = prefill;
			grow();
			textareaEl?.focus();
			onPrefillConsumed?.();
		}
	});

	function submit() {
		const trimmed = value.trim();
		if (!trimmed || streaming || disabled) return;
		onSend(trimmed);
		value = "";
	}

	function onKeydown(event: KeyboardEvent) {
		if (event.key === "Enter" && !event.shiftKey) {
			event.preventDefault();
			submit();
		}
	}

</script>

<form
	class="composer glass"
	onsubmit={(event) => {
		event.preventDefault();
		submit();
	}}
>
	<textarea
		bind:this={textareaEl}
		bind:value
		rows="1"
		placeholder="Ask anything…"
		aria-label="Message"
		disabled={disabled}
		onkeydown={onKeydown}
	></textarea>
	<div class="row">
		<span class="hint">Enter to send · Shift+Enter for a new line</span>
		<button
			type="submit"
			class="send"
			aria-label={streaming ? "Stop" : "Send message"}
			disabled={streaming ? false : !value.trim() || disabled}
			onclick={(event) => {
				if (streaming) {
					event.preventDefault();
					onStop();
				}
			}}
		>
			{#if streaming}
				<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>
			{:else}
				<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg>
			{/if}
		</button>
	</div>
</form>

<style>
	.composer {
		border-radius: 28px;
		padding: 16px 10px 10px 16px;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.composer:has(textarea:focus-visible) {
		outline: 2px solid var(--focus);
		outline-offset: 2px;
	}

	textarea {
		width: 100%;
		resize: none;
		background: transparent;
		border: 0;
		outline: none;
		font: inherit;
		font-size: 15px;
		line-height: 1.5;
		max-height: 160px;
		padding: 0;
		color: inherit;
	}

	textarea::placeholder {
		color: var(--text-3);
	}

	.row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
	}

	.hint {
		font-size: 12px;
		color: var(--text-3);
	}

	.send {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 36px;
		height: 36px;
		border-radius: 999px;
		background: var(--invert-bg);
		color: var(--invert-fg);
		flex: none;
	}

	.send svg {
		width: 18px;
		height: 18px;
	}

	.send:disabled {
		opacity: 0.4;
		cursor: not-allowed;
	}
</style>
