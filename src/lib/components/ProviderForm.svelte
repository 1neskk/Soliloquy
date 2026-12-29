<script lang="ts">
	import { untrack } from "svelte";
	import type { ProviderInput, ProviderKind, ProviderSummary } from "$lib/domain/types";

	interface Props {
		initial: ProviderSummary | null;
		onSubmit: (input: ProviderInput) => void;
		onCancel: () => void;
	}

	let { initial, onSubmit, onCancel }: Props = $props();

	let name = $state(untrack(() => initial?.name ?? ""));
	let kind = $state<ProviderKind>(
		untrack(() => initial?.kind ?? "openai-compatible")
	);
	let baseUrl = $state(untrack(() => initial?.baseUrl ?? ""));
	let enabled = $state(untrack(() => initial?.enabled ?? true));
	let apiKey = $state("");

	const editing = $derived(initial !== null);
	const keyPlaceholder = $derived(
		editing ? "Leave empty to keep the current key" : "Leave empty for providers without a key"
	);

	function submit(event: SubmitEvent) {
		event.preventDefault();
		onSubmit({ name: name.trim(), kind, baseUrl, enabled, apiKey });
	}
</script>

<form class="form glass condense" onsubmit={submit}>
	<div class="field">
		<label for="provider-name">Name</label>
		<input id="provider-name" bind:value={name} type="text" autocomplete="off" required />
	</div>
	<div class="field">
		<label for="provider-kind">Kind</label>
		<select id="provider-kind" bind:value={kind}>
			<option value="openai-compatible">OpenAI-compatible</option>
			<option value="anthropic-compatible">Anthropic-compatible</option>
		</select>
	</div>
	<div class="field">
		<label for="provider-base-url">Base URL</label>
		<input id="provider-base-url" bind:value={baseUrl} type="url" autocomplete="off" required />
	</div>
	<div class="field check">
		<input id="provider-enabled" type="checkbox" bind:checked={enabled} />
		<label for="provider-enabled">Enabled</label>
	</div>
	<div class="field">
		<label for="provider-api-key">API key</label>
		<input
			id="provider-api-key"
			bind:value={apiKey}
			type="password"
			placeholder={keyPlaceholder}
			autocomplete="off"
		/>
	</div>
	<div class="actions">
		<button type="submit" class="primary">{editing ? "Save changes" : "Add provider"}</button>
		{#if editing}
			<button type="button" class="ghost" onclick={onCancel}>Cancel</button>
		{/if}
	</div>
</form>

<style>
	.form {
		--bead: 0.94;

		border-radius: 28px;
		padding: 24px;
		display: flex;
		flex-direction: column;
		gap: 16px;
	}

	.field {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.field label {
		font-size: 13px;
		font-weight: 500;
		color: var(--text-2);
	}

	.field input[type="text"],
	.field input[type="url"],
	.field input[type="password"],
	.field select {
		width: 100%;
		padding: 10px 14px;
		border: 1px solid var(--hairline);
		border-radius: 14px;
		background: var(--surface-2);
		box-shadow: inset 0 1px 3px var(--glass-shade);
		color: var(--text-1);
		font: inherit;
	}

	.field option {
		background: var(--surface);
	}

	.field input::placeholder {
		color: var(--text-3);
	}

	.field.check {
		flex-direction: row;
		align-items: center;
		gap: 8px;
	}

	.field.check input {
		width: 16px;
		height: 16px;
		accent-color: var(--text-1);
	}

	.actions {
		display: flex;
		gap: 8px;
	}

	.primary {
		padding: 10px 18px;
		border-radius: 14px;
		background: var(--invert-bg);
		color: var(--invert-fg);
		font-weight: 500;
	}

	.ghost {
		padding: 10px 18px;
		border-radius: 14px;
		border: 1px solid var(--hairline);
		font-weight: 500;
	}
</style>
