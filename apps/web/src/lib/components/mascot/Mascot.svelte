<script lang="ts">
	import { useGameElements, type GameElements } from './game-elements.ts';
	import MascotArt from './MascotArt.svelte';
	import type { Expression } from './mascot.ts';

	interface Props {
		expression?: Expression;
		/** What it is called for assistive technology. Without one the drawing is decoration and hidden from it. */
		label?: string;
		size?: 'sm' | 'md' | 'lg' | 'xl';
		/** A slow bob, for the one place that wants it. Only with the setting at full, and never with reduced motion. */
		animated?: boolean;
		/** Overrides the game elements setting that the layout provides. */
		setting?: GameElements;
		class?: string;
	}

	let {
		expression = 'neutral',
		label,
		size = 'md',
		animated = false,
		setting,
		class: className
	}: Props = $props();

	const current = useGameElements();
	const mode = $derived(setting ?? current());
</script>

<!--
	@component
	Lemma, the mascot: a small round character as an SVG, built from the theme
	tokens, in the colour of the course around it (data-course on an ancestor;
	the accent without one). Four expressions: neutral, happy, thinking,
	encouraging. With the game elements setting at off it is not drawn at all.
	It moves only when asked to and only at full, and not with reduced motion.
-->
{#if mode !== 'off'}
	<svg
		class={['mascot', className]}
		data-size={size}
		data-animated={(animated && mode === 'full') || undefined}
		viewBox="0 0 160 160"
		role={label ? 'img' : undefined}
		aria-label={label}
		aria-hidden={label ? undefined : 'true'}
		focusable="false"
	>
		<MascotArt {expression} />
	</svg>
{/if}

<style>
	.mascot {
		display: block;
		flex: none;
		height: auto;
	}

	.mascot[data-size='sm'] {
		width: 3rem;
	}

	.mascot[data-size='md'] {
		width: 6rem;
	}

	.mascot[data-size='lg'] {
		width: 9rem;
	}

	.mascot[data-size='xl'] {
		width: 12rem;
	}

	.mascot[data-animated] {
		animation: bob 3s var(--motion-ease-in-out) infinite;
	}

	@keyframes bob {
		50% {
			transform: translateY(calc(var(--motion-distance-small) * -1));
		}
	}

	/* The tokens already collapse the distance; this stops the loop as well. */
	@media (prefers-reduced-motion: reduce) {
		.mascot[data-animated] {
			animation: none;
		}
	}

	:global([data-motion='reduced']) .mascot[data-animated] {
		animation: none;
	}
</style>
