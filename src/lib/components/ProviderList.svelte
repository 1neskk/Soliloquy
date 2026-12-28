<script lang="ts">
	import type { ProviderSummary, ProviderTestResult } from "$lib/domain/types";
	import { linger } from "$lib/linger";
	import ConfirmDialog from "$lib/components/ConfirmDialog.svelte";

	interface Props {
		providers: ProviderSummary[];
		onToggleEnabled: (provider: ProviderSummary) => void;
		onEdit: (provider: ProviderSummary) => void;
		onDelete: (provider: ProviderSummary) => void;
	}

	let { providers, onToggleEnabled, onEdit, onDelete }: Props = $props();

	type TestState =
		| { status: "pending" }
		| { status: "done"; result: ProviderTestResult };

	let tests = $state<Record<string, TestState>>({});
	let confirmDialog: ConfirmDialog;

	function isPending(id: string): boolean {
		return tests[id]?.status === "pending";
	}

	function resultFor(id: string): ProviderTestResult | undefined {
		const state = tests[id];
		return state?.status === "done" ? state.result : undefined;
	}

	function modelsFor(id: string): string[] | undefined {
		const result = resultFor(id);
		return result?.ok ? result.models : undefined;
	}

	function messageFor(id: string): string | undefined {
		const result = resultFor(id);
		return result && !result.ok ? result.message : undefined;
	}

	async function handleDelete(provider: ProviderSummary, button: HTMLElement) {
		const confirmed = await confirmDialog.ask(
			{
				title: "Delete provider?",
				text: `"${provider.name}" will be deleted. Its chats stay. This can't be undone.`,
				action: "Delete"
			},
			button
		);
		if (confirmed) onDelete(provider);
	}

	async function test(provider: ProviderSummary) {
		tests[provider.id] = { status: "pending" };
		try {
			const response = await fetch(`/api/providers/${provider.id}/test`, {
				method: "POST"
			});
			if (!response.ok) {
				tests[provider.id] = {
					status: "done",
					result: { ok: false, message: `HTTP ${response.status}` }
				};
				return;
			}
			tests[provider.id] = {
				status: "done",
				result: (await response.json()) as ProviderTestResult
			};
		} catch (error) {
			tests[provider.id] = {
				status: "done",
				result: {
					ok: false,
					message: error instanceof Error ? error.message : "Test failed"
				}
			};
		}
	}
</script>

<div class="list">
	{#each providers as provider, index (provider.id)}
		<article class="card condense" style:--i={index + 1} out:linger>
			<div class="head">
				<h2>{provider.name}</h2>
				<label class="toggle">
					<input
						type="checkbox"
						checked={provider.enabled}
						onchange={() => onToggleEnabled(provider)}
					/>
					<span>{provider.enabled ? "Enabled" : "Disabled"}</span>
				</label>
			</div>
			<p class="meta">{provider.kind}</p>
			<p class="meta url">{provider.baseUrl}</p>
			<div class="actions">
				<button type="button" onclick={() => test(provider)}>Test</button>
				<button type="button" onclick={() => onEdit(provider)}>Edit</button>
				<button type="button" onclick={(event) => void handleDelete(provider, event.currentTarget)}>Delete</button>
			</div>
			{#if isPending(provider.id)}
				<p class="result">Testing…</p>
			{:else if modelsFor(provider.id)}
				<ul class="result models condense">
					{#each modelsFor(provider.id) ?? [] as modelId (modelId)}
						<li>{modelId}</li>
					{/each}
				</ul>
			{:else if messageFor(provider.id)}
				<p class="result condense">{messageFor(provider.id)}</p>
			{/if}
		</article>
	{/each}
</div>

<ConfirmDialog bind:this={confirmDialog} />

<style>
	.list {
		position: relative;
		display: flex;
		flex-direction: column;
		gap: 12px;
	}

	.card {
		background: var(--surface);
		border: 1px solid var(--hairline);
		border-radius: 20px;
		padding: 18px 20px;
		display: flex;
		flex-direction: column;
		gap: 6px;
		/* Lets heights animate from and to auto. A flex item also needs min-height to get smaller than its content. */
		interpolate-size: allow-keywords;
		min-height: 0;
		transition:
			height var(--settle),
			margin var(--settle),
			padding var(--settle),
			opacity 160ms ease-out,
			scale var(--settle),
			filter 160ms ease-out;
	}

	/* A deleted provider evaporates and the cards below move up. The margin takes back the gap. */
	.card:global([inert]) {
		height: 0;
		margin-bottom: -12px;
		padding-block: 0;
		overflow: clip;
		opacity: 0;
		scale: 0.95;
		filter: blur(8px);
	}

	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
	}

	.head h2 {
		font-size: 16px;
		font-weight: 600;
	}

	.toggle {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		font-size: 13px;
		color: var(--text-2);
		cursor: pointer;
	}

	.toggle input {
		width: 16px;
		height: 16px;
		accent-color: var(--text-1);
	}

	.meta {
		font-size: 13px;
		color: var(--text-2);
	}

	.meta.url {
		color: var(--text-3);
		overflow-wrap: anywhere;
	}

	.actions {
		display: flex;
		gap: 8px;
		margin-top: 8px;
	}

	.actions button {
		padding: 7px 12px;
		border: 1px solid var(--hairline);
		border-radius: 12px;
		font-weight: 500;
	}

	/* A result opens the card. It starts as tall as the line it replaces. */
	.result {
		min-height: 0;
		margin-top: 8px;
		overflow: clip;
		font-size: 13px;
		color: var(--text-2);
		transition: height var(--settle);

		@starting-style {
			height: 1lh;
		}
	}

	.result.models {
		list-style: none;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
		font-family: var(--font-mono);
		font-size: 13px;
	}
</style>
