<script lang="ts">
	import type { Expression } from './mascot.ts';

	let { expression = 'neutral' }: { expression?: Expression } = $props();
</script>

<!--
	@component
	The drawing of the character, in a 160 by 160 box, as a group of shapes to
	put inside an svg. Round body in the course colour, a thick edge in its deep
	shade, the face in its ink. There is no sad or angry face. The character, from
	the top of its ears to the bottom of its feet, is centred in the box, so that it
	lines up with what stands beside it.
-->
<g class="art" data-expression={expression} transform="translate(0 -6)">
	{#if expression === 'encouraging'}
		<path class="arm" d="M126 98 L144 72" />
	{/if}
	<circle class="ear" cx="44" cy="42" r="15" />
	<circle class="ear" cx="116" cy="42" r="15" />
	<rect class="foot" x="46" y="130" width="28" height="16" rx="8" />
	<rect class="foot" x="86" y="130" width="28" height="16" rx="8" />
	<circle class="body" cx="80" cy="86" r="52" />
	{#if expression === 'encouraging'}
		<circle class="hand" cx="146" cy="66" r="10" />
	{/if}
	<circle class="cheek" cx="48" cy="98" r="8" />
	<circle class="cheek" cx="112" cy="98" r="8" />

	{#if expression === 'happy'}
		<path class="line" d="M52 82 Q62 68 72 82" />
		<path class="line" d="M88 82 Q98 68 108 82" />
		<path class="fill" d="M62 98 Q80 126 98 98 Z" />
	{:else if expression === 'thinking'}
		<circle class="eye" cx="66" cy="76" r="5.5" />
		<circle class="eye" cx="102" cy="76" r="5.5" />
		<path class="line" d="M92 62 L112 58" />
		<path class="line" d="M70 108 L90 104" />
		<circle class="bubble" cx="130" cy="34" r="5" />
		<circle class="bubble" cx="142" cy="18" r="8" />
	{:else if expression === 'encouraging'}
		<circle class="eye" cx="64" cy="80" r="5.5" />
		<circle class="eye" cx="96" cy="80" r="5.5" />
		<path class="line" d="M54 66 L72 62" />
		<path class="line" d="M88 62 L106 66" />
		<path class="line" d="M62 100 Q80 118 98 100" />
	{:else}
		<circle class="eye" cx="64" cy="80" r="5.5" />
		<circle class="eye" cx="96" cy="80" r="5.5" />
		<path class="line" d="M68 102 Q80 108 92 102" />
	{/if}
</g>

<style>
	.body,
	.ear {
		fill: var(--course);
		stroke: var(--course-deep);
		stroke-width: 6;
	}

	.foot,
	.arm {
		fill: var(--course-deep);
		stroke: var(--course-deep);
		stroke-width: 6;
		stroke-linecap: round;
	}

	.arm {
		fill: none;
		stroke-width: 10;
	}

	.hand {
		fill: var(--course);
		stroke: var(--course-deep);
		stroke-width: 6;
	}

	.cheek {
		fill: var(--course-tint);
		opacity: 0.8;
	}

	.eye {
		fill: var(--course-ink);
	}

	.line {
		fill: none;
		stroke: var(--course-ink);
		stroke-width: 5;
		stroke-linecap: round;
		stroke-linejoin: round;
	}

	.fill {
		fill: var(--course-ink);
		stroke: var(--course-ink);
		stroke-width: 5;
		stroke-linejoin: round;
	}

	.bubble {
		fill: var(--surface-raised);
		stroke: var(--course-deep);
		stroke-width: 4;
	}
</style>
