<script>
	import "../app.css";
	import PointerLight from "$lib/components/PointerLight.svelte";

	let { children } = $props();
</script>

<!-- The glass lens. It has no feImage on purpose: Chromium redraws one per panel per frame. -->
<svg width="0" height="0" style="position: absolute" aria-hidden="true">
	<filter id="liquid" x="0" y="0" width="1" height="1" color-interpolation-filters="sRGB">
		<!-- The slope of the blurred panel box is its edge normal. Red holds x, green holds y. -->
		<feFlood flood-color="#fff" />
		<feGaussianBlur stdDeviation="6" result="box" />
		<feOffset in="box" dx="4" result="right" />
		<feOffset in="box" dx="-4" />
		<feComposite in2="right" operator="arithmetic" k2="1" k3="-1" k4="0.5" />
		<feColorMatrix values="0 0 0 1 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0 1" result="x" />
		<feOffset in="box" dy="4" result="down" />
		<feOffset in="box" dy="-4" />
		<feComposite in2="down" operator="arithmetic" k2="1" k3="-1" k4="0.5" />
		<feColorMatrix values="0 0 0 0 0  0 0 0 1 0  0 0 0 0 0  0 0 0 0 1" />
		<feBlend in2="x" mode="screen" result="normals" />

		<!-- A clear, bent rim over a frosted center. -->
		<feDisplacementMap in="SourceGraphic" in2="normals" scale="46" xChannelSelector="R" yChannelSelector="G" />
		<feGaussianBlur stdDeviation="1.2" result="bent" />
		<feColorMatrix in="box" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -3 3" result="edge" />
		<feComposite in="bent" in2="edge" operator="in" result="rim" />
		<feGaussianBlur in="SourceGraphic" stdDeviation="14" result="frost" />
		<feMerge>
			<feMergeNode in="frost" />
			<feMergeNode in="rim" />
		</feMerge>

		<!-- Tone limit. Black lifts to 0.7 and near-white stays put, so labels keep AA contrast. -->
		<feComponentTransfer>
			<feFuncR type="gamma" amplitude="0.3" exponent="4" offset="0.7" />
			<feFuncG type="gamma" amplitude="0.3" exponent="4" offset="0.7" />
			<feFuncB type="gamma" amplitude="0.3" exponent="4" offset="0.7" />
		</feComponentTransfer>
	</filter>
</svg>

<PointerLight />

{@render children()}
