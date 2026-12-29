<script lang="ts">
	import { onMount } from "svelte";
	import ConfirmDialog from "$lib/components/ConfirmDialog.svelte";
	import { describeDocument, uploadDocument } from "$lib/documents";
	import type { DocumentInfo, ProviderSummary } from "$lib/domain/types";
	import { linger } from "$lib/linger";

	interface Props {
		providers: ProviderSummary[];
		/** Loads the providers again, after a change to who can search. */
		onProvidersChanged: () => Promise<void>;
	}

	interface Upload {
		id: number;
		name: string;
		/** Share of the file that was sent, from 0 to 1. */
		sent: number;
		error: string | null;
	}

	let { providers, onProvidersChanged }: Props = $props();

	/** Null until the list has loaded. */
	let documents = $state<DocumentInfo[] | null>(null);
	let uploads: Upload[] = $state([]);
	/** What happened, for screen readers. */
	let log: string[] = $state([]);
	let error: string | null = $state(null);
	let dropping = $state(false);

	let sectionEl: HTMLElement;
	let inputEl: HTMLInputElement;
	let addEl: HTMLButtonElement;
	let confirmDialog: ConfirmDialog;

	const enabled = $derived(providers.filter((provider) => provider.enabled));
	const unread = $derived(
		documents !== null &&
			documents.length > 0 &&
			!enabled.some((provider) => provider.readsDocuments)
	);

	onMount(async () => {
		try {
			const response = await fetch("/api/documents");
			if (!response.ok) throw new Error(`HTTP ${response.status}`);
			documents = (await response.json()) as DocumentInfo[];
		} catch (caught) {
			error = `Couldn't load the documents: ${reason(caught)}`;
		}
	});

	function reason(caught: unknown): string {
		return caught instanceof Error ? caught.message : "request failed";
	}

	let nextId = 0;
	/** One upload at a time. Each reads its whole file into the memory of the server. */
	let queue = Promise.resolve();

	function add(files: FileList) {
		for (const file of files) {
			// A new try replaces the error of the last one.
			uploads = uploads.filter((entry) => !entry.error || entry.name !== file.name);
			uploads.push({ id: nextId++, name: file.name, sent: 0, error: null });
			const upload = uploads[uploads.length - 1];
			queue = queue.then(() => run(upload, file));
		}
	}

	async function run(upload: Upload, file: File) {
		try {
			const added = await uploadDocument(file, (share) => (upload.sent = share));
			documents = [added, ...(documents ?? []).filter((entry) => entry.name !== added.name)];
			uploads = uploads.filter((entry) => entry.id !== upload.id);
			log.push(`${added.name} was added.`);
		} catch (caught) {
			upload.error = reason(caught);
			log.push(`${upload.name} was not added. ${upload.error}`);
		}
	}

	function dismiss(upload: Upload) {
		uploads = uploads.filter((entry) => entry.id !== upload.id);
		addEl.focus();
	}

	function onDragOver(event: DragEvent) {
		if (!event.dataTransfer?.types.includes("Files")) return;
		// On the whole window, because the browser opens a file that misses the section.
		event.preventDefault();
		dropping = sectionEl.contains(event.target as Node);
		event.dataTransfer.dropEffect = dropping ? "copy" : "none";
	}

	function onDrop(event: DragEvent) {
		if (!dropping || !event.dataTransfer) return;
		event.preventDefault();
		dropping = false;
		add(event.dataTransfer.files);
	}

	async function remove(document: DocumentInfo, button: HTMLElement) {
		const confirmed = await confirmDialog.ask(
			{
				title: "Delete document?",
				text: `"${document.name}" will be deleted. Chats that quoted it keep those passages. This can't be undone.`,
				action: "Delete"
			},
			button
		);
		if (!confirmed) return;
		error = null;
		try {
			const response = await fetch(`/api/documents/${encodeURIComponent(document.name)}`, {
				method: "DELETE"
			});
			// 404 means another tab already deleted it.
			if (!response.ok && response.status !== 404) throw new Error(`HTTP ${response.status}`);
			documents = (documents ?? []).filter((entry) => entry.name !== document.name);
			log.push(`${document.name} was deleted.`);
			addEl.focus();
		} catch (caught) {
			error = `Couldn't delete "${document.name}": ${reason(caught)}`;
		}
	}

	async function permit(provider: ProviderSummary, box: HTMLInputElement) {
		error = null;
		try {
			const response = await fetch(`/api/providers/${provider.id}`, {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ readsDocuments: box.checked })
			});
			if (!response.ok) throw new Error(`HTTP ${response.status}`);
		} catch (caught) {
			error = `Couldn't change who can search the documents: ${reason(caught)}`;
		}
		await onProvidersChanged();
		// After a failure the value is the same as before, so Svelte leaves the box as the user clicked it.
		box.checked = providers.some((entry) => entry.id === provider.id && entry.readsDocuments);
	}
</script>

<svelte:window
	ondragover={onDragOver}
	ondrop={onDrop}
	ondragleave={(event) => {
		// Null when the pointer leaves the window.
		if (!event.relatedTarget) dropping = false;
	}}
/>

<section bind:this={sectionEl} class={["card", { dropping }]} aria-label="Documents">
	<div class="head">
		<p class="meta">PDF or text files, up to 20 MB each. You can also drop them here.</p>
		<button bind:this={addEl} type="button" class="add" onclick={() => inputEl.click()}>
			Add files
		</button>
		<input
			bind:this={inputEl}
			type="file"
			multiple
			hidden
			onchange={() => {
				if (inputEl.files) add(inputEl.files);
				// So that the same file can be chosen again.
				inputEl.value = "";
			}}
		/>
	</div>

	{#each uploads as upload (upload.id)}
		<div class="row condense">
			<div class="text">
				<p class="name">{upload.name}</p>
				<p class="meta">
					{#if upload.error}
						Not added. {upload.error}
					{:else if upload.sent === 1}
						Reading…
					{:else if upload.sent > 0}
						Uploading {Math.floor(upload.sent * 100)}%
					{:else}
						Waiting…
					{/if}
				</p>
			</div>
			{#if upload.error}
				<button
					type="button"
					class="action"
					aria-label="Dismiss the error for {upload.name}"
					onclick={() => dismiss(upload)}
				>
					Dismiss
				</button>
			{/if}
		</div>
	{/each}

	{#each documents ?? [] as document (document.name)}
		<div class="row condense" out:linger>
			<div class="text">
				<p class="name">{document.name}</p>
				<p class="meta">{describeDocument(document)}</p>
			</div>
			<button
				type="button"
				class="action"
				aria-label="Delete {document.name}"
				onclick={(event) => void remove(document, event.currentTarget)}
			>
				Delete
			</button>
		</div>
	{/each}
	{#if documents?.length === 0 && uploads.length === 0}
		<p class="row meta">No documents yet. Add files that you want to ask questions about.</p>
	{/if}
</section>

{#if error}
	<p class="notice condense" role="alert">{error}</p>
{/if}

{#if unread}
	<p class="notice condense">
		<strong>No model can use these documents yet.</strong>
		{enabled.length > 0 ? "Turn on a provider below." : "Enable a provider above first."}
	</p>
{/if}

{#if enabled.length > 0}
	<fieldset class="card">
		<legend>Who can search them</legend>
		<p class="meta">
			When a provider is on, its models can search all documents, and the passages they find are
			sent to it.
		</p>
		{#each enabled as provider (provider.id)}
			<label class="row">
				<span class="name">{provider.name}</span>
				<input
					type="checkbox"
					checked={provider.readsDocuments}
					onchange={(event) => void permit(provider, event.currentTarget)}
				/>
			</label>
		{/each}
	</fieldset>
{/if}

<div class="sr-only" role="log">
	{#each log as line, index (index)}
		<p>{line}</p>
	{/each}
</div>

<ConfirmDialog bind:this={confirmDialog} />

<style>
	.card {
		position: relative;
		margin: 0;
		padding: 18px 20px 6px;
		border: 1px solid var(--hairline);
		border-radius: 20px;
		background: var(--surface);
	}

	/* The edge answers while a file hangs over the section. */
	.dropping {
		border-color: var(--text-1);
		box-shadow: 0 0 0 1px var(--text-1);
	}

	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 16px;
		padding-bottom: 14px;
	}

	.meta {
		font-size: 13px;
		color: var(--text-2);
		overflow-wrap: anywhere;
	}

	.add {
		flex: none;
		padding: 10px 18px;
		border-radius: 14px;
		background: var(--invert-bg);
		color: var(--invert-fg);
		font-weight: 500;
	}

	.row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 16px;
		padding: 12px 0;
		border-top: 1px solid var(--hairline);
		/* Lets the height animate from auto. */
		interpolate-size: allow-keywords;
		transition:
			height var(--settle),
			padding var(--settle),
			opacity 160ms ease-out,
			scale var(--settle),
			filter 160ms ease-out;
	}

	/* A deleted document evaporates and the rows below move up. */
	.row:global([inert]) {
		height: 0;
		padding-block: 0;
		overflow: clip;
		opacity: 0;
		scale: 0.95;
		filter: blur(8px);
	}

	.text {
		min-width: 0;
	}

	.name {
		font-weight: 500;
		overflow-wrap: anywhere;
	}

	.action {
		flex: none;
		padding: 7px 12px;
		border: 1px solid var(--hairline);
		border-radius: 12px;
		font-weight: 500;
	}

	.notice {
		padding: 12px 16px;
		border: 1px solid var(--text-1);
		border-radius: 12px;
		background: var(--surface);
	}

	legend {
		float: left;
		width: 100%;
		font-size: 16px;
		font-weight: 600;
	}

	legend + .meta {
		clear: both;
		padding: 6px 0 12px;
	}

	label.row {
		cursor: pointer;
	}

	label input {
		flex: none;
		width: 16px;
		height: 16px;
		accent-color: var(--text-1);
	}
</style>
