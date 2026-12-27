<script lang="ts">
	import type { ModelRef } from "$lib/domain/types";
	import type { ModelGroup } from "$lib/chat/types";

	interface Props {
		groups: ModelGroup[];
		selected: ModelRef | null;
		onSelect: (model: ModelRef) => void;
	}

	let { groups, selected, onSelect }: Props = $props();

	let open = $state(false);
	let activeIndex = $state(-1);
	let menuEl: HTMLElement | undefined = $state();
	let buttonEl: HTMLButtonElement | undefined = $state();

	interface Row {
		group: ModelGroup;
		modelId: string;
	}

	let rows: Row[] = $derived(
		groups.flatMap((group) => group.models.map((modelId) => ({ group, modelId })))
	);

	function isSelected(row: Row): boolean {
		return selected?.providerId === row.group.providerId && selected?.modelId === row.modelId;
	}

	function rowIndex(group: ModelGroup, modelId: string): number {
		return rows.findIndex(
			(row) => row.group.providerId === group.providerId && row.modelId === modelId
		);
	}

	function closeMenu() {
		open = false;
		activeIndex = -1;
	}

	function choose(row: Row) {
		onSelect({ providerId: row.group.providerId, modelId: row.modelId });
		closeMenu();
		buttonEl?.focus();
	}

	function moveActive(delta: number) {
		if (rows.length === 0) return;
		if (activeIndex < 0) {
			activeIndex = delta > 0 ? 0 : rows.length - 1;
		} else {
			activeIndex = (activeIndex + delta + rows.length) % rows.length;
		}
	}

	function onMenuKeydown(event: KeyboardEvent) {
		if (event.key === "Escape") {
			event.preventDefault();
			closeMenu();
			buttonEl?.focus();
		} else if (event.key === "ArrowDown") {
			event.preventDefault();
			moveActive(1);
		} else if (event.key === "ArrowUp") {
			event.preventDefault();
			moveActive(-1);
		} else if (event.key === "Enter" || event.key === " ") {
			if (activeIndex >= 0 && rows[activeIndex]) {
				event.preventDefault();
				choose(rows[activeIndex]);
			}
		}
	}

	$effect(() => {
		if (open && menuEl) {
			menuEl.focus();
		}
	});

	$effect(() => {
		if (!open) return;
		const handler = (event: MouseEvent) => {
			if (
				menuEl &&
				buttonEl &&
				!menuEl.contains(event.target as Node) &&
				!buttonEl.contains(event.target as Node)
			) {
				closeMenu();
			}
		};
		document.addEventListener("mousedown", handler);
		return () => document.removeEventListener("mousedown", handler);
	});
</script>

<div class="picker">
	<button
		bind:this={buttonEl}
		class="pill glass"
		aria-haspopup="listbox"
		aria-expanded={open}
		aria-label="Select model"
		onclick={() => {
			open = !open;
			activeIndex = open ? rows.findIndex(isSelected) : -1;
		}}
	>
		<span>{selected?.modelId ?? "No model"}</span>
		<svg class="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
	</button>
	{#if open}
		<div
			bind:this={menuEl}
			class="menu glass"
			role="listbox"
			aria-label="Models"
			tabindex="0"
			onkeydown={onMenuKeydown}
		>
			{#each groups as group (group.providerId)}
				<div class="group-label">{group.name}</div>
				{#each group.models as modelId (modelId)}
					<button
						class="option {rowIndex(group, modelId) === activeIndex ? 'active' : ''}"
						role="option"
						aria-selected={isSelected({ group, modelId })}
						onclick={() => choose({ group, modelId })}
						onmouseenter={() => (activeIndex = rowIndex(group, modelId))}
					>
						{modelId}
					</button>
				{/each}
			{/each}
		</div>
	{/if}
</div>

<style>
	.picker {
		position: relative;
		display: inline-block;
	}

	.pill {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 36px;
		padding: 0 12px;
		border-radius: 999px;
		font-size: 14px;
		font-weight: 500;
	}

	.pill .chev {
		width: 14px;
		height: 14px;
		opacity: 0.6;
	}

	.menu {
		position: absolute;
		top: calc(100% + 8px);
		left: 0;
		z-index: 50;
		min-width: 240px;
		padding: 8px;
		border-radius: 14px;
		display: flex;
		flex-direction: column;
		gap: 2px;
		max-height: 320px;
		overflow-y: auto;
	}

	.group-label {
		font-size: 11px;
		font-weight: 600;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--text-3);
		padding: 8px 10px 4px;
	}

	.option {
		text-align: left;
		padding: 8px 10px;
		border-radius: 8px;
		font-size: 14px;
		font-weight: 500;
	}

	.option:hover,
	.option.active {
		background: var(--surface-2);
	}
</style>
