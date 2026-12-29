<script lang="ts">
	import { tick } from "svelte";
	import type { ModelRef } from "$lib/domain/types";
	import type { ModelGroup } from "$lib/chat/types";
	import { filterModels } from "$lib/chat/models";
	import { linger } from "$lib/linger";

	interface Props {
		groups: ModelGroup[];
		selected: ModelRef | null;
		onSelect: (model: ModelRef) => void;
	}

	let { groups, selected, onSelect }: Props = $props();

	const uid = $props.id();

	let open = $state(false);
	let query = $state("");
	/** Position in `rows`. The search field keeps the focus, so this is what the arrow keys move. */
	let activeIndex = $state(-1);
	let pickerEl: HTMLElement | undefined = $state();
	let buttonEl: HTMLButtonElement | undefined = $state();
	let listEl: HTMLElement | undefined = $state();
	let searchEl: HTMLInputElement | undefined = $state();

	/** The matching models under their providers, each with its position in `rows`. */
	const sections = $derived.by(() => {
		let index = 0;
		return filterModels(groups, query).map(({ providerId, name, models }) => ({
			providerId,
			name,
			options: models.map(({ id }) => ({ index: index++, model: { providerId, modelId: id } }))
		}));
	});
	const rows: ModelRef[] = $derived(
		sections.flatMap((section) => section.options.map((option) => option.model))
	);

	function isSelected(model: ModelRef): boolean {
		return selected?.providerId === model.providerId && selected.modelId === model.modelId;
	}

	async function activate(index: number) {
		activeIndex = index;
		await tick();
		listEl?.querySelector(".active")?.scrollIntoView({ block: "nearest" });
	}

	async function openMenu() {
		open = true;
		query = "";
		await activate(rows.findIndex(isSelected));
		// On a touch screen, focus would open the keyboard over the list.
		if (!window.matchMedia("(pointer: coarse)").matches) searchEl?.focus();
	}

	function closeMenu(returnFocus = true) {
		open = false;
		if (returnFocus) buttonEl?.focus();
	}

	function choose(model: ModelRef) {
		onSelect(model);
		closeMenu();
	}

	function moveActive(delta: number) {
		if (rows.length === 0) return;
		const from = activeIndex < 0 && delta < 0 ? 0 : activeIndex;
		void activate((from + delta + rows.length) % rows.length);
	}

	function onSearch() {
		// Enter takes the first match. An empty search goes back to the current model.
		void activate(query.trim() ? 0 : rows.findIndex(isSelected));
	}

	function onKeydown(event: KeyboardEvent) {
		// These keys belong to the input method while it composes a character.
		if (event.isComposing) return;
		if (event.key === "Escape") {
			closeMenu();
		} else if (event.key === "ArrowDown") {
			moveActive(1);
		} else if (event.key === "ArrowUp") {
			moveActive(-1);
		} else if (event.key === "Enter") {
			if (rows[activeIndex]) choose(rows[activeIndex]);
		} else {
			return;
		}
		event.preventDefault();
	}

	function onFocusOut(event: FocusEvent) {
		// No target means the window lost focus, or a click that onMousedown handles.
		if (event.relatedTarget && !pickerEl?.contains(event.relatedTarget as Node)) {
			closeMenu(false);
		}
	}

	function onMousedown(event: MouseEvent) {
		if (open && !pickerEl?.contains(event.target as Node)) closeMenu(false);
	}
</script>

<svelte:document onmousedown={onMousedown} />

<div bind:this={pickerEl} class="picker" onfocusout={onFocusOut}>
	<button
		bind:this={buttonEl}
		class="pill drop"
		aria-haspopup="dialog"
		aria-expanded={open}
		aria-label="Select model"
		onclick={() => (open ? closeMenu() : void openMenu())}
	>
		<span>{selected?.modelId ?? "No model"}</span>
		<svg class="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
	</button>
	{#if open}
		<div class="menu glass pour" role="dialog" aria-label="Select model" out:linger>
			<div class="search">
				<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>
				<input
					bind:this={searchEl}
					bind:value={query}
					type="text"
					role="combobox"
					aria-label="Search models"
					aria-autocomplete="list"
					aria-expanded="true"
					aria-controls="{uid}-list"
					aria-activedescendant={rows[activeIndex] ? `${uid}-${activeIndex}` : undefined}
					placeholder="Search models"
					autocomplete="off"
					autocapitalize="off"
					spellcheck="false"
					oninput={onSearch}
					onkeydown={onKeydown}
				/>
			</div>
			<!-- A click on a row or the scrollbar must not take the focus, and the keys with it, from the search. -->
			<div
				bind:this={listEl}
				id="{uid}-list"
				class="list flow"
				role="listbox"
				aria-label="Models"
				tabindex="-1"
				onmousedown={(event) => event.preventDefault()}
			>
				{#each sections as { providerId, name, options } (providerId)}
					<div class="provider" role="group" aria-labelledby="{uid}-{providerId}">
						<div id="{uid}-{providerId}" class="name">{name}</div>
						{#each options as { index, model } (model.modelId)}
							<button
								id="{uid}-{index}"
								class={["option", { active: index === activeIndex }]}
								role="option"
								tabindex="-1"
								aria-selected={isSelected(model)}
								onclick={() => choose(model)}
								onpointermove={() => (activeIndex = index)}
							>
								<span>{model.modelId}</span>
								{#if isSelected(model)}
									<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 5 5L20 7"/></svg>
								{/if}
							</button>
						{/each}
					</div>
				{/each}
			</div>
			<p class="none" role="status">{rows.length === 0 ? "No models found" : ""}</p>
		</div>
	{/if}
</div>

<style>
	.picker {
		position: relative;
		min-width: 0;
	}

	.pill {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 40px;
		padding: 0 14px 0 18px;
		border-radius: 999px;
		font-size: 14px;
		font-weight: 500;
		max-width: 100%;
	}

	.pill span {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.pill .chev {
		flex: none;
		width: 14px;
		height: 14px;
		opacity: 0.6;
		transition: rotate var(--spring-control);
	}

	.pill[aria-expanded="true"] .chev {
		rotate: 180deg;
	}

	.menu {
		/* The middle of the button above. */
		--from: 60px -34px;

		position: absolute;
		top: calc(100% + 14px);
		left: 0;
		z-index: 50;
		/* A fixed width, so the menu does not jump while the search narrows the list. */
		width: min(340px, 100vw - 74px);
		padding: 10px;
		border-radius: 24px;
	}

	.search {
		position: relative;
	}

	.search svg {
		position: absolute;
		top: 12px;
		left: 12px;
		width: 16px;
		height: 16px;
		color: var(--text-3);
		pointer-events: none;
	}

	.search input {
		width: 100%;
		height: 40px;
		padding: 0 12px 0 36px;
		border: 1px solid var(--hairline);
		border-radius: 14px;
		background: var(--surface-2);
		box-shadow: inset 0 1px 3px var(--glass-shade);
		color: inherit;
		font: inherit;
	}

	.search input:focus-visible {
		outline-offset: -1px;
	}

	.search input::placeholder {
		color: var(--text-3);
	}

	.list {
		--drop-radius: 10px;
		/* No bounce: it would push the end of the list and make it scroll. */
		--flow: var(--settle);

		display: flex;
		flex-direction: column;
		gap: 8px;
		max-height: min(400px, 100dvh - 160px);
		margin-top: 10px;
		overflow-y: auto;
		border-radius: 14px;
	}

	/* The droplet runs over the solid cards, under the text of the rows. */
	.list::before {
		z-index: 0;
	}

	/* Solid, like the provider cards in settings. The name can then stay on top while models pass under it. */
	.provider {
		display: flex;
		flex-direction: column;
		flex: none;
		gap: 2px;
		padding: 0 4px 4px;
		border-radius: 14px;
		background: var(--surface);
	}

	.name {
		position: sticky;
		top: 0;
		z-index: 2;
		margin: 0 -4px 2px;
		padding: 8px 14px;
		border-bottom: 1px solid var(--hairline);
		border-radius: 14px 14px 0 0;
		background: var(--surface);
		font-size: 13px;
		font-weight: 600;
		overflow-wrap: anywhere;
	}

	.option {
		--give: 0.985;

		position: relative;
		z-index: 1;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 8px 10px;
		border-radius: 10px;
		text-align: left;
		font-size: 14px;
		color: var(--text-2);
		/* Keeps the row clear of the sticky name when the arrow keys scroll to it. */
		scroll-margin-top: 42px;
	}

	.option span {
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.option svg {
		flex: none;
		width: 16px;
		height: 16px;
	}

	.option.active,
	.option[aria-selected="true"] {
		color: var(--text-1);
	}

	.option[aria-selected="true"] {
		font-weight: 500;
	}

	.none {
		margin: 0;
		font-size: 13px;
		color: var(--text-3);
	}

	.none:not(:empty) {
		padding: 4px 12px 8px;
	}
</style>
