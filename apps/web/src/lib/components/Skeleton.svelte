<script lang="ts">
	import type { HTMLAttributes } from 'svelte/elements';

	interface Props extends HTMLAttributes<HTMLSpanElement> {
		/** A line of text, a block such as a button or a row, or a circle. */
		variant?: 'line' | 'block' | 'circle';
		/** Any CSS length. The default is the whole row, or the height for a circle. */
		width?: string;
		height?: string;
	}

	let { variant = 'line', width, height, class: className, ...rest }: Props = $props();
</script>

<!--
	@component
	The outline of something that is still loading: the layout is there before
	the content is. It is hidden from assistive technology; the region that
	loads says so in words (role status), once.
-->
<span
	class={['skeleton', className]}
	data-variant={variant}
	style:width
	style:height
	aria-hidden="true"
	{...rest}
></span>

<style>
	.skeleton {
		display: block;
		background-color: var(--surface-sunken);
		animation: skeleton-pulse 2s cubic-bezier(0.4, 0, 0.6, 1) infinite;
	}

	.skeleton[data-variant='line'] {
		height: 1rem;
		border-radius: 9999px;
	}

	.skeleton[data-variant='block'] {
		height: 2rem;
		border-radius: var(--radius-control);
	}

	.skeleton[data-variant='circle'] {
		width: 2.5rem;
		height: 2.5rem;
		border-radius: 9999px;
	}

	@keyframes skeleton-pulse {
		50% {
			opacity: 0.5;
		}
	}
</style>
