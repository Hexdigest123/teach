<script lang="ts">
	import { useGameElements, type GameElements } from './game-elements.ts';
	import MascotArt from './MascotArt.svelte';

	interface Props {
		/** Nothing to list, or something that failed. */
		kind: 'empty' | 'error';
		/** Overrides the game elements setting that the layout provides. */
		setting?: GameElements;
		class?: string;
	}

	let { kind, setting, class: className }: Props = $props();

	const current = useGameElements();
	const mascot = $derived((setting ?? current()) !== 'off');
</script>

<!--
	@component
	The drawing for an empty state or an error state, for the illustration slot
	of EmptyState and ErrorState. With the mascot: Lemma, glad over an empty
	slot, or thinking beside pieces that did not fit. With the game elements
	setting at off: the same shapes without the character. Decoration only, so
	it is hidden from assistive technology.
-->
<svg
	class={['illustration', className]}
	viewBox="0 0 240 180"
	aria-hidden="true"
	focusable="false"
	data-kind={kind}
	data-mascot={mascot || undefined}
>
	<!-- Every drawing is centred in the box: the character on the middle line, standing in its slot. -->
	{#if kind === 'empty'}
		<rect class="slot" x="40" y={mascot ? 126 : 118} width="160" height="28" rx="14" />
		<circle class="dot" cx="96" cy={mascot ? 140 : 132} r="5" />
		<circle class="dot" cx="120" cy={mascot ? 140 : 132} r="5" />
		<circle class="dot" cx="144" cy={mascot ? 140 : 132} r="5" />
		{#if mascot}
			<g transform="translate(52 11) scale(0.85)"><MascotArt expression="happy" /></g>
		{:else}
			<circle class="ring" cx="120" cy="70" r="34" />
			<path class="stroke" d="M120 56 V84 M106 70 H134" />
		{/if}
	{:else}
		<rect
			class="piece"
			x="24"
			y="104"
			width="44"
			height="44"
			rx="12"
			transform="rotate(-12 46 126)"
		/>
		<rect
			class="piece alt"
			x="176"
			y="112"
			width="40"
			height="40"
			rx="12"
			transform="rotate(14 196 132)"
		/>
		{#if mascot}
			<g transform="translate(52 20) scale(0.85)"><MascotArt expression="thinking" /></g>
		{:else}
			<circle class="ring" cx="120" cy="82" r="38" />
			<path class="stroke" d="M106 64 V100 M134 64 V100" />
		{/if}
	{/if}
</svg>

<style>
	.illustration {
		display: block;
		width: min(15rem, 100%);
		height: auto;
	}

	.slot {
		fill: var(--surface-sunken);
		stroke: var(--line-strong);
		stroke-width: 4;
		stroke-dasharray: 10 8;
		stroke-linecap: round;
	}

	.dot {
		fill: var(--course);
	}

	.ring {
		fill: var(--course-tint);
		stroke: var(--course-deep);
		stroke-width: 6;
	}

	.stroke {
		fill: none;
		stroke: var(--course-deep);
		stroke-width: 8;
		stroke-linecap: round;
	}

	.piece {
		fill: var(--course);
		stroke: var(--course-deep);
		stroke-width: 5;
	}

	.piece.alt {
		fill: var(--course-tint);
	}
</style>
