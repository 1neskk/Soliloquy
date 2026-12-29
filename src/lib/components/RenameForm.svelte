<script lang="ts">
	import { onDestroy, untrack } from "svelte";
	import { MAX_TITLE_LENGTH } from "$lib/chat/types";

	interface Props {
		title: string;
		/** The model that writes suggestions. Null hides the button. */
		modelId: string | null;
		/** Resolves to false when the save failed and the form should stay. */
		onSave: (title: string) => Promise<boolean>;
		/** Resolves to null when there is no suggestion. */
		onSuggest: (signal: AbortSignal) => Promise<string | null>;
		onDone: () => void;
	}

	let { title, modelId, onSave, onSuggest, onDone }: Props = $props();

	let draft = $state(untrack(() => title));
	let suggesting = $state(false);
	let inputEl: HTMLInputElement | undefined = $state();

	const closed = new AbortController();
	onDestroy(() => closed.abort());

	function selectAll(input: HTMLInputElement) {
		input.focus();
		input.select();
	}

	async function save(event: SubmitEvent) {
		event.preventDefault();
		const next = draft.trim();
		if (!next || next === title || (await onSave(next))) onDone();
	}

	async function suggest() {
		suggesting = true;
		const suggestion = await onSuggest(closed.signal);
		if (closed.signal.aborted) return;
		suggesting = false;
		if (suggestion) draft = suggestion;
		inputEl?.focus();
	}

	function onKeydown(event: KeyboardEvent) {
		if (event.key !== "Escape") return;
		// The drawer also closes on Escape. Here it only cancels the rename.
		event.stopPropagation();
		onDone();
	}
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<form onsubmit={save} onkeydown={onKeydown}>
	<input
		bind:this={inputEl}
		bind:value={draft}
		{@attach selectAll}
		aria-label="Chat title"
		aria-busy={suggesting}
		readonly={suggesting}
		maxlength={MAX_TITLE_LENGTH}
		autocomplete="off"
	/>
	{#if modelId}
		<button
			type="button"
			class="icon-btn condense"
			aria-label="Suggest a title with {modelId}"
			title="Suggest a title with {modelId}"
			disabled={suggesting}
			onclick={() => void suggest()}
		>
			<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 4l1.9 5.1L18 11l-5.1 1.9L11 18l-1.9-5.1L4 11l5.1-1.9zM19 15v5M16.5 17.5h5"/></svg>
		</button>
	{/if}
	<button type="submit" class="icon-btn condense" aria-label="Save title">
		<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 5 5L20 7"/></svg>
	</button>
</form>

<style>
	form {
		display: flex;
		align-items: center;
		flex: 1;
		min-width: 0;
		padding: 0 8px 0 4px;
	}

	input {
		flex: 1;
		min-width: 0;
		height: 36px;
		margin-right: 4px;
		padding: 0 8px;
		border: 0;
		border-radius: 10px;
		background: var(--surface-2);
		color: inherit;
		font: inherit;
		font-weight: 500;
	}

	/* The title stays where it was and the field forms around it. */
	input {
		animation: well var(--settle);
		transition: opacity var(--settle);
	}

	@keyframes well {
		from {
			background-color: transparent;
		}
	}

	input[aria-busy="true"],
	.icon-btn:disabled {
		opacity: 0.5;
	}
</style>
