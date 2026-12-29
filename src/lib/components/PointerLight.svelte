<script lang="ts">
	import { prefersReducedMotion, Spring } from "svelte/motion";

	/** The bevel catches light from this far away. Matches the mask of `.glass::after`. */
	const REACH = 180;

	// The light trails the pointer a little, as if it moved through liquid.
	const light = new Spring({ x: 0, y: 0, level: 0 }, { stiffness: 0.14, damping: 0.75 });

	function shine(event: PointerEvent) {
		if (prefersReducedMotion.current) return;
		// A finger lights the glass only while it is down.
		if (event.type === "pointermove" && event.pointerType === "touch") return;
		const { clientX: x, clientY: y } = event;
		// Rises where the pointer is, not where it was last seen.
		if (light.current.level < 0.01) void light.set({ x, y, level: 0 }, { instant: true });
		light.target = { x, y, level: 1 };
	}

	function fade() {
		light.target = { ...light.current, level: 0 };
	}

	$effect(() => {
		const { x, y, level } = light.current;
		const panels = Array.from(document.querySelectorAll<HTMLElement>(".glass"), (panel) => ({
			panel,
			box: panel.getBoundingClientRect()
		}));
		for (const { panel, box } of panels) {
			const near =
				x > box.left - REACH && x < box.right + REACH && y > box.top - REACH && y < box.bottom + REACH;
			panel.style.setProperty("--light", near ? level.toFixed(3) : "0");
			if (!near) continue;
			panel.style.setProperty("--light-x", `${(x - box.left).toFixed(1)}px`);
			panel.style.setProperty("--light-y", `${(y - box.top).toFixed(1)}px`);
		}
	});
</script>

<svelte:window
	onpointermove={shine}
	onpointerdown={shine}
	onpointerup={(event) => event.pointerType === "touch" && fade()}
	onpointercancel={fade}
/>
<svelte:document onpointerleave={fade} />
