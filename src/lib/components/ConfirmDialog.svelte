<script lang="ts">
	import { tick } from "svelte";

	interface Question {
		title: string;
		text: string;
		/** The label of the button that goes ahead. */
		action: string;
	}

	const uid = $props.id();

	let dialogEl: HTMLDialogElement;
	/** Stays after the answer, so the panel keeps its text while it leaves. */
	let question: Question | null = $state(null);
	let from = $state("0 0");
	let answer: ((confirmed: boolean) => void) | undefined;

	/** Pours the dialog out of `opener`. Resolves to false when the user cancels. */
	export async function ask(next: Question, opener: HTMLElement): Promise<boolean> {
		question = next;
		// The text has to be there first. It sets the height, and a screen reader reads it on opening.
		await tick();
		dialogEl.returnValue = "";
		dialogEl.showModal();
		// The offsets ignore the scale that the panel starts from. Its client rect would not.
		const button = opener.getBoundingClientRect();
		const x = button.left + button.width / 2 - dialogEl.offsetLeft;
		const y = button.top + button.height / 2 - dialogEl.offsetTop;
		from = `${x}px ${y}px`;
		return new Promise((resolve) => (answer = resolve));
	}
</script>

<!-- Keys stay in here. The drawer below also listens for Escape and Tab. -->
<dialog
	bind:this={dialogEl}
	class="glass pour"
	style:--from={from}
	role="alertdialog"
	closedby="any"
	aria-labelledby="{uid}-title"
	aria-describedby="{uid}-text"
	onkeydown={(event) => event.stopPropagation()}
	onclose={() => answer?.(dialogEl.returnValue === "confirm")}
>
	<h2 id="{uid}-title">{question?.title}</h2>
	<p id="{uid}-text">{question?.text}</p>
	<!-- Cancel comes first, so it gets the focus and a stray Enter is harmless. -->
	<form method="dialog">
		<button class="cancel" value="cancel">Cancel</button>
		<button class="confirm" value="confirm">{question?.action}</button>
	</form>
</dialog>

<style>
	dialog {
		position: fixed;
		inset: 0;
		z-index: 60;
		width: min(360px, 100vw - 32px);
		margin: auto;
		padding: 14px;
		border-radius: 28px;
		color: inherit;
	}

	dialog::backdrop {
		background: var(--scrim);
		opacity: 0;
		transition:
			opacity var(--settle),
			overlay var(--settle) allow-discrete;
	}

	dialog[open]::backdrop {
		opacity: 1;

		@starting-style {
			opacity: 0;
		}
	}

	h2 {
		padding: 8px 10px 0;
		font-size: 16px;
		font-weight: 600;
	}

	p {
		margin: 6px 0 20px;
		padding: 0 10px;
		color: var(--text-2);
		overflow-wrap: anywhere;
	}

	form {
		display: flex;
		gap: 8px;
	}

	button {
		--give: 0.975;

		flex: 1;
		height: 44px;
		border-radius: 14px;
		font-weight: 500;
	}

	.cancel {
		background: var(--surface-2);
	}

	.confirm {
		background: var(--invert-bg);
		color: var(--invert-fg);
	}
</style>
