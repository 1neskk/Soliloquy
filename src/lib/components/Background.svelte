<script module lang="ts">
	// Kept between mounts, so the light does not jump when you change pages.
	let phase = 0;
	// Starts dimmed, so the light rises once the page has loaded.
	let dim = 1;
</script>

<script lang="ts">
	import { onMount } from "svelte";
	import { prefersReducedMotion } from "svelte/motion";
	import fragmentSource from "./background.glsl?raw";

	interface Props {
		/** Dims and slows the light behind text that people read. */
		reading?: boolean;
	}

	let { reading = false }: Props = $props();

	const VERTEX_SOURCE = "attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }";
	const READING_SPEED = 0.25;

	let canvas: HTMLCanvasElement;
	let draw = $state.raw<() => void>();

	function compile(gl: WebGLRenderingContext, type: number, source: string): WebGLShader {
		const shader = gl.createShader(type)!;
		gl.shaderSource(shader, source);
		gl.compileShader(shader);
		return shader;
	}

	onMount(() => {
		// Without WebGL the canvas stays transparent and the page shows plain --bg.
		const gl = canvas.getContext("webgl", { antialias: false, depth: false });
		if (!gl) return;

		const program = gl.createProgram()!;
		gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX_SOURCE));
		const fragment = compile(gl, gl.FRAGMENT_SHADER, fragmentSource);
		gl.attachShader(program, fragment);
		gl.linkProgram(program);
		if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
			if (!gl.isContextLost()) {
				console.error("Background shader failed:", gl.getShaderInfoLog(fragment), gl.getProgramInfoLog(program));
			}
			return;
		}
		gl.useProgram(program);

		// One triangle that covers the whole canvas.
		gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
		gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
		gl.enableVertexAttribArray(0);
		gl.vertexAttribPointer(gl.getAttribLocation(program, "p"), 2, gl.FLOAT, false, 0, 0);

		const uResolution = gl.getUniformLocation(program, "u_resolution");
		const uPhase = gl.getUniformLocation(program, "u_phase");
		const uReading = gl.getUniformLocation(program, "u_reading");

		draw = () => {
			const { clientWidth: width, clientHeight: height } = canvas;
			if (canvas.width !== width || canvas.height !== height) {
				canvas.width = width;
				canvas.height = height;
				gl.viewport(0, 0, width, height);
			}
			gl.uniform2f(uResolution, width, height);
			gl.uniform1f(uPhase, phase);
			gl.uniform1f(uReading, dim);
			gl.drawArrays(gl.TRIANGLES, 0, 3);
		};

		return () => gl.getExtension("WEBGL_lose_context")?.loseContext();
	});

	$effect(() => {
		if (!draw) return;
		const render = draw;
		const target = reading ? 1 : 0;

		if (prefersReducedMotion.current) {
			dim = target;
			render();
			return;
		}

		let last = performance.now();
		let frame = requestAnimationFrame(function tick(now) {
			// Each frame also redraws the glass. The slow light needs only about 30 a second.
			if (dim > 0.99 && now - last < 32) {
				frame = requestAnimationFrame(tick);
				return;
			}
			// Capped, so the light does not jump after the tab was hidden.
			const seconds = Math.min(Math.max(now - last, 0) / 1000, 0.1);
			last = now;
			dim += (target - dim) * (1 - Math.exp(-5 * seconds));
			phase += seconds * (1 + (READING_SPEED - 1) * dim);
			render();
			frame = requestAnimationFrame(tick);
		});
		return () => cancelAnimationFrame(frame);
	});
</script>

<svelte:window onresize={() => draw?.()} />

<canvas bind:this={canvas} aria-hidden="true"></canvas>

<style>
	canvas {
		position: fixed;
		inset: 0;
		z-index: -1;
		width: 100%;
		height: 100%;
		pointer-events: none;
		filter: var(--ambient-filter);
		opacity: var(--ambient-opacity);
	}
</style>
