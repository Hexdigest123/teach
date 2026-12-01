<script lang="ts">
	interface Props {
		/** The word: "Start", "Open" or "Review". */
		text: string;
		/** A slow bob, only with the game elements at full and never with reduced motion. */
		animated?: boolean;
		class?: string;
	}

	let { text, animated = false, class: className }: Props = $props();
</script>

<!--
	@component
	The speech bubble over the current node of the lesson path: one word in the course colour on
	a raised surface, with the chunky lower edge of the controls and a tail that points at the node.
	It is part of the node's button, so its word is the visible label of that button.
-->
<span class={['bubble', className]} data-animated={animated || undefined}>{text}</span>

<style>
	.bubble {
		position: relative;
		display: inline-block;
		padding: 0.3125rem 0.875rem;
		border: 2px solid var(--course-deep);
		border-block-end-width: 4px;
		border-radius: 0.75rem;
		background-color: var(--surface-raised);
		color: var(--course-text);
		font-size: 0.9375rem;
		font-weight: 800;
		letter-spacing: 0.06em;
		line-height: 1.2;
		text-transform: uppercase;
		white-space: nowrap;
	}

	/* The tail: a square turned on its corner, with the two edges that face the node. */
	.bubble::after {
		content: '';
		position: absolute;
		inset-block-start: 100%;
		inset-inline-start: 50%;
		width: 0.75rem;
		height: 0.75rem;
		border: solid var(--course-deep);
		border-width: 0 4px 4px 0;
		background-color: var(--surface-raised);
		translate: -50% -45%;
		rotate: 45deg;
	}

	.bubble[data-animated] {
		animation: bob 2.4s var(--motion-ease-in-out) infinite;
	}

	@keyframes bob {
		50% {
			transform: translateY(calc(var(--motion-distance-small) * -1));
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.bubble[data-animated] {
			animation: none;
		}
	}

	:global([data-motion='reduced']) .bubble[data-animated] {
		animation: none;
	}
</style>
