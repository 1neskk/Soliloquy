<script lang="ts">
	import { onMount } from "svelte";
	import { resolve } from "$app/paths";
	import Background from "$lib/components/Background.svelte";
	import Documents from "$lib/components/Documents.svelte";
	import ProviderForm from "$lib/components/ProviderForm.svelte";
	import ProviderList from "$lib/components/ProviderList.svelte";
	import type { ProviderInput, ProviderSummary } from "$lib/domain/types";

	let providers: ProviderSummary[] = $state([]);
	let editing: ProviderSummary | null = $state(null);
	let error: string | null = $state(null);

	async function refresh() {
		try {
			const response = await fetch("/api/providers");
			if (!response.ok) {
				error = `Failed to load providers: HTTP ${response.status}`;
				return;
			}
			providers = (await response.json()) as ProviderSummary[];
			error = null;
		} catch (caught) {
			error = caught instanceof Error ? caught.message : "Failed to load providers";
		}
	}

	onMount(() => {
		void refresh();
	});

	async function handleSubmit(input: ProviderInput) {
		try {
			const response = await fetch(
				editing ? `/api/providers/${editing.id}` : "/api/providers",
				{
					method: editing ? "PUT" : "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(input)
				}
			);
			if (!response.ok) {
				error = `Failed to save provider: HTTP ${response.status}`;
				return;
			}
			editing = null;
			await refresh();
		} catch (caught) {
			error = caught instanceof Error ? caught.message : "Failed to save provider";
		}
	}

	async function handleToggle(provider: ProviderSummary) {
		try {
			const response = await fetch(`/api/providers/${provider.id}`, {
				method: "PUT",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					name: provider.name,
					kind: provider.kind,
					baseUrl: provider.baseUrl,
					enabled: !provider.enabled,
					apiKey: ""
				} satisfies ProviderInput)
			});
			if (!response.ok) {
				error = `Failed to update provider: HTTP ${response.status}`;
				return;
			}
			await refresh();
		} catch (caught) {
			error = caught instanceof Error ? caught.message : "Failed to update provider";
		}
	}

	async function handleDelete(provider: ProviderSummary) {
		try {
			const response = await fetch(`/api/providers/${provider.id}`, {
				method: "DELETE"
			});
			if (!response.ok) {
				error = `Failed to delete provider: HTTP ${response.status}`;
				return;
			}
			if (editing?.id === provider.id) editing = null;
			await refresh();
		} catch (caught) {
			error = caught instanceof Error ? caught.message : "Failed to delete provider";
		}
	}
</script>

<Background reading />

<main class="column">
	<a class="back glass condense" href={resolve("/")}>← Back</a>
	<h1>Providers</h1>
	{#if error}
		<p class="error condense">{error}</p>
	{/if}
	{#key editing?.id ?? "new"}
		<ProviderForm initial={editing} onSubmit={handleSubmit} onCancel={() => (editing = null)} />
	{/key}
	<ProviderList
		{providers}
		onToggleEnabled={handleToggle}
		onEdit={(provider) => (editing = provider)}
		onDelete={handleDelete}
	/>
	<h1>Documents</h1>
	<Documents {providers} onProvidersChanged={refresh} />
</main>

<style>
	.column {
		max-width: 720px;
		margin: 0 auto;
		padding: 16px 24px 48px;
		display: flex;
		flex-direction: column;
		gap: 20px;
	}

	@media (max-width: 640px) {
		.column {
			padding: 16px 16px 48px;
		}
	}

	.back {
		align-self: flex-start;
		padding: 9px 16px;
		border-radius: 999px;
		color: inherit;
		text-decoration: none;
		font-weight: 500;
	}

	h1 {
		font-size: 30px;
		font-weight: 600;
		letter-spacing: -0.02em;
	}

	h1:not(:first-of-type) {
		margin-top: 28px;
	}

	.error {
		color: var(--text-2);
		font-size: 14px;
	}
</style>
