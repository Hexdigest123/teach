<script lang="ts">
	interface Props {
		/** The same seed draws the same picture: the id of the course, so a course keeps its look. */
		seed: string;
		/** Fill: drawn on the bright fill of the course, as on a card. Deep: on its deep shade, as on the band. */
		on?: 'fill' | 'deep';
		class?: string;
	}

	let { seed, on = 'fill', class: className }: Props = $props();

	/** A small generator of numbers from the seed: the same text gives the same numbers. */
	function numbers(text: string): () => number {
		let state = 2166136261;
		for (const char of text) state = Math.imul(state ^ (char.codePointAt(0) ?? 0), 16777619);
		return () => {
			state = Math.imul(state ^ (state >>> 15), 2246822507);
			state = Math.imul(state ^ (state >>> 13), 3266489909);
			state ^= state >>> 16;
			return (state >>> 0) / 4294967296;
		};
	}

	const shapes = $derived.by(() => {
		const next = numbers(seed);
		const between = (low: number, high: number) => Math.round(low + (high - low) * next());
		const tile = between(36, 50);
		return {
			blob: { cx: between(240, 290), cy: between(30, 130), r: between(62, 82) },
			tile: { x: between(150, 200), y: between(78, 104), size: tile, turn: between(-24, 24) },
			ring: { cx: between(176, 226), cy: between(18, 46), r: between(14, 22) },
			dots: [0, 1, 2].map((index) => ({ cx: 120 + index * 16, cy: between(128, 142) }))
		};
	});
</script>

<!--
	@component
	The picture of a course: flat shapes in the shades of its colour, drawn behind the band and
	the cover of a course card. Each course gets its own arrangement from its id. Decoration only.
-->
<svg
	class={['course-art', className]}
	data-on={on}
	viewBox="0 0 320 160"
	preserveAspectRatio="xMaxYMid slice"
	aria-hidden="true"
	focusable="false"
>
	<circle class="blob" cx={shapes.blob.cx} cy={shapes.blob.cy} r={shapes.blob.r} />
	<rect
		class="tile"
		x={shapes.tile.x}
		y={shapes.tile.y}
		width={shapes.tile.size}
		height={shapes.tile.size}
		rx="12"
		transform={`rotate(${shapes.tile.turn} ${shapes.tile.x + shapes.tile.size / 2} ${shapes.tile.y + shapes.tile.size / 2})`}
	/>
	<circle class="ring" cx={shapes.ring.cx} cy={shapes.ring.cy} r={shapes.ring.r} />
	{#each shapes.dots as dot (dot.cx)}
		<circle class="dot" cx={dot.cx} cy={dot.cy} r="4" />
	{/each}
</svg>

<style>
	.course-art {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		pointer-events: none;
	}

	.blob {
		fill: color-mix(in oklab, var(--course-deep) 30%, transparent);
	}

	.tile {
		fill: color-mix(in oklab, var(--course-tint) 55%, transparent);
		stroke: color-mix(in oklab, var(--course-deep) 45%, transparent);
		stroke-width: 4;
	}

	.ring {
		fill: none;
		stroke: color-mix(in oklab, var(--course-ink) 22%, transparent);
		stroke-width: 6;
	}

	.dot {
		fill: color-mix(in oklab, var(--course-ink) 26%, transparent);
	}

	/* On the deep shade the shapes are drawn in the light steps of the colour. */
	.course-art[data-on='deep'] .blob {
		fill: color-mix(in oklab, var(--course) 38%, transparent);
	}

	.course-art[data-on='deep'] .tile {
		fill: color-mix(in oklab, var(--course) 30%, transparent);
		stroke: color-mix(in oklab, var(--course-tint) 45%, transparent);
	}

	.course-art[data-on='deep'] .ring {
		stroke: color-mix(in oklab, var(--on-deep) 22%, transparent);
	}

	.course-art[data-on='deep'] .dot {
		fill: color-mix(in oklab, var(--on-deep) 35%, transparent);
	}
</style>
