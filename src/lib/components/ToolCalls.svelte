<script lang="ts">
	import { outHref } from "$lib/chat/out";
	import { describeCall, resultPieces } from "$lib/chat/tool-calls";
	import type { ToolCall } from "$lib/domain/types";

	interface Props {
		calls: ToolCall[];
		/** Whether the reply is still in progress. */
		streaming: boolean;
	}

	let { calls, streaming }: Props = $props();
</script>

<!-- Keyed by place, because some servers use the same id twice. -->
<div class="calls">
	{#each calls as call, index (index)}
		{#if call.result}
			<details>
				<summary>
					<span class="line">{describeCall(call, streaming)}</span>
					<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>
				</summary>
				<!-- The text of documents and web pages is never rendered as HTML or markdown. It takes focus so that the keyboard can scroll it. -->
				<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- the addresses of other sites -->
				<div class="result" role="region" aria-label="Result" tabindex="0">{#each resultPieces(call.result) as { text, url }, index (index)}{#if url}<a href={outHref(url)} title={url} target="_blank" rel="noopener noreferrer">{text}</a>{:else}{text}{/if}{/each}</div>
			</details>
		{:else}
			<p class="line">{describeCall(call, streaming)}</p>
		{/if}
	{/each}
</div>

<style>
	.calls {
		display: flex;
		flex-direction: column;
		gap: 4px;
		font-size: 13px;
		color: var(--text-2);
	}

	summary {
		display: flex;
		align-items: center;
		gap: 4px;
		width: fit-content;
		max-width: 100%;
		list-style: none;
		cursor: pointer;
	}

	summary::-webkit-details-marker {
		display: none;
	}

	summary:hover {
		color: var(--text-1);
	}

	.line {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	/* Long queries are cut off until the call is open. */
	details[open] .line {
		white-space: normal;
	}

	svg {
		flex: none;
		width: 12px;
		height: 12px;
		transition: rotate var(--spring-control);
	}

	details[open] svg {
		rotate: 90deg;
	}

	.result {
		max-height: 240px;
		margin: 6px 0 4px;
		padding: 12px 16px;
		overflow: auto;
		scrollbar-width: thin;
		border: 1px solid var(--hairline);
		border-radius: 12px;
		background: var(--surface-2);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}

	.result a {
		text-decoration: underline;
		text-underline-offset: 2px;
	}
</style>
