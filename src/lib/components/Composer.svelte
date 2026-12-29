<script lang="ts">
	import { prefersReducedMotion } from "svelte/motion";

	interface Props {
		streaming: boolean;
		disabled?: boolean;
		/** Whether the server can search the web. Without it there is no switch. */
		webSearch: boolean;
		/** Whether the next message may use the web. */
		web: boolean;
		prefill?: string | null;
		onSend: (content: string) => void;
		onStop: () => void;
		onPrefillConsumed?: () => void;
	}

	let {
		streaming,
		disabled = false,
		webSearch,
		web = $bindable(),
		prefill = null,
		onSend,
		onStop,
		onPrefillConsumed
	}: Props = $props();

	let value = $state("");
	/** The text takes its new height at once. The card follows on a spring. */
	let height: number | undefined = $state();
	let formEl: HTMLFormElement | undefined = $state();
	let waveEl: HTMLElement | undefined = $state();
	let sendEl: HTMLButtonElement | undefined = $state();
	let textareaEl: HTMLTextAreaElement | undefined = $state();

	function grow() {
		if (!textareaEl) return;
		textareaEl.style.height = "auto";
		height = Math.min(textareaEl.scrollHeight, 160);
		textareaEl.style.height = `${height}px`;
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

	/** Sends a ring of light through the glass from a point on the screen. The card swells as it passes. */
	function ripple(x: number, y: number) {
		if (!formEl || !waveEl || prefersReducedMotion.current) return;
		const box = formEl.getBoundingClientRect();
		waveEl.style.setProperty("--x", `${x - box.left}px`);
		waveEl.style.setProperty("--y", `${y - box.top}px`);
		waveEl.animate({ "--wave": [0, 1] }, { duration: 1200, easing: "cubic-bezier(0.3, 0.45, 0.45, 1)" });
		formEl.animate(
			{ scale: ["1", "1.007 1.035", "0.999 0.992", "1"], offset: [0, 0.3, 0.65, 1] },
			{ duration: 620, easing: "ease-in-out" }
		);
	}

	/** Where the pointer is pressed right now. */
	let press: PointerEvent | null = null;
	/** The window lost the focus and the field kept it. Coming back is no reason for a wave. */
	let away = false;

	function onFocus() {
		if (away) {
			away = false;
		} else if (press) {
			ripple(press.clientX, press.clientY);
		} else if (textareaEl) {
			// The keyboard has no point of contact. The text caret is the closest thing.
			const box = textareaEl.getBoundingClientRect();
			ripple(box.left, box.top + box.height / 2);
		}
	}

	function submit() {
		const trimmed = value.trim();
		if (!trimmed || streaming || disabled) return;
		onSend(trimmed);
		value = "";
		const box = sendEl?.getBoundingClientRect();
		if (box) ripple(box.left + box.width / 2, box.top + box.height / 2);
	}

	function onKeydown(event: KeyboardEvent) {
		if (event.key === "Enter" && !event.shiftKey) {
			event.preventDefault();
			submit();
		}
	}
</script>

<svelte:window onpointerup={() => (press = null)} onpointercancel={() => (press = null)} />

<form
	bind:this={formEl}
	class="composer glass"
	onpointerdown={(event) => (press = event)}
	onsubmit={(event) => {
		event.preventDefault();
		submit();
	}}
>
	<div bind:this={waveEl} class="wave"></div>
	<div class="field" style:height={height && `${height}px`}>
		<textarea
			bind:this={textareaEl}
			bind:value
			rows="1"
			placeholder="Ask anything…"
			aria-label="Message"
			disabled={disabled}
			onfocus={onFocus}
			onblur={() => (away = document.activeElement === textareaEl)}
			onkeydown={onKeydown}
		></textarea>
	</div>
	<div class="row">
		{#if webSearch}
			<!-- A press keeps the focus where it is, so typing goes on. -->
			<button
				type="button"
				class="web"
				aria-pressed={web}
				onmousedown={(event) => event.preventDefault()}
				onclick={() => (web = !web)}
			>
				<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.6 2.6 4 5.6 4 9s-1.4 6.4-4 9c-2.6-2.6-4-5.6-4-9s1.4-6.4 4-9Z"/></svg>
				Web
			</button>
		{/if}
		<span class="hint" aria-live="polite">
			{web
				? "Searches leave this server. Documents are off."
				: "Enter to send · Shift+Enter for a new line"}
		</span>
		<button
			bind:this={sendEl}
			type="submit"
			class="send swap"
			aria-label={streaming ? "Stop" : "Send message"}
			disabled={streaming ? false : !value.trim() || disabled}
			onclick={(event) => {
				if (streaming) {
					event.preventDefault();
					onStop();
				}
			}}
		>
			<svg class="arrow" style:--shown={streaming ? 0 : 1} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg>
			<svg style:--shown={streaming ? 1 : 0} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>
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
		transition:
			translate var(--spring-panel),
			--lit var(--settle);
	}

	/* Focus is light caught in the glass, not a line around it. It spreads from the point of contact. */
	.composer:has(textarea:focus-visible) {
		--lit: 1;
		translate: 0 -2px;
		transition:
			translate var(--spring-panel),
			--lit 600ms ease-out;
	}

	/*
	 * A ring of light with an echo behind it, faint on the face and bright on the rim. It widens as
	 * it travels. Only the size of the gradient changes, for the same reason as in .glass::after.
	 */
	.wave,
	.wave::before {
		--ring: color-mix(in srgb, var(--color) calc((1 - var(--wave)) * 100%), transparent);
		--echo: color-mix(in srgb, var(--color) calc((1 - var(--wave)) * 35%), transparent);

		position: absolute;
		inset: 0;
		border-radius: inherit;
		background: radial-gradient(
			circle calc(var(--wave) * 1000px) at var(--x) var(--y),
			transparent 25%,
			var(--echo) 40%,
			transparent 55%,
			var(--ring) 92%,
			transparent
		);
		pointer-events: none;
	}

	.wave {
		--color: var(--glass-wave);

		z-index: -1;
	}

	.wave::before {
		--color: var(--glass-glint);
		--wave: inherit;

		content: "";
		padding: 1.5px;
		mask:
			linear-gradient(#000 0 0) content-box exclude,
			linear-gradient(#000 0 0);
	}

	@property --wave {
		syntax: "<number>";
		inherits: false;
		initial-value: 0;
	}

	/* Without glass there is no light to catch. */
	@media (prefers-reduced-transparency: reduce), (forced-colors: active) {
		.composer:has(textarea:focus-visible) {
			outline: 2px solid var(--focus);
			outline-offset: 2px;
		}
	}

	/* Text sits on the bottom edge, so a new line slides the older ones up. */
	.field {
		display: flex;
		align-items: end;
		overflow: clip;
		transition: height var(--settle);
	}

	textarea {
		flex: none;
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
		gap: 8px;
	}

	.web {
		display: flex;
		align-items: center;
		gap: 6px;
		flex: none;
		height: 32px;
		margin-left: -6px;
		padding: 0 12px 0 9px;
		border: 1px solid var(--hairline);
		border-radius: 999px;
		font-size: 13px;
		font-weight: 500;
		color: var(--text-2);
	}

	.web[aria-pressed="true"] {
		border-color: var(--text-1);
		background: color-mix(in srgb, var(--text-1) 16%, transparent);
		color: var(--text-1);
	}

	.web svg {
		width: 16px;
		height: 16px;
	}

	.hint {
		flex: 1;
		font-size: 12px;
		color: var(--text-3);
	}

	.send {
		--give: 0.86;

		place-content: center;
		width: 36px;
		height: 36px;
		border-radius: 999px;
		background: var(--invert-bg);
		color: var(--invert-fg);
		flex: none;
		overflow: clip;
	}

	.send svg {
		width: 18px;
		height: 18px;
	}

	/* The arrow leaves the way it points. */
	.send .arrow {
		translate: 0 calc((1 - var(--shown)) * -24px);
		scale: 1;
	}

	.send:disabled {
		opacity: 0.4;
		scale: 0.92;
		cursor: not-allowed;
	}
</style>
