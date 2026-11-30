<script lang="ts">
	import type { LearnerStatus } from '@teach/core';
	import { m } from '#lib/paraglide/messages.js';
	import { statusLabel } from './labels.ts';
	import StatusGlyph from './StatusGlyph.svelte';

	interface Props {
		status: LearnerStatus;
		fragile?: boolean;
		progress?: number | null;
		/** The size of the drawing. */
		size?: 'sm' | 'md' | 'lg';
		/** Write the word next to the node. Without it the node names itself to assistive technology. */
		word?: boolean;
		class?: string;
	}

	let {
		status,
		fragile = false,
		progress = null,
		size = 'md',
		word = false,
		class: className
	}: Props = $props();

	const name = $derived(
		fragile ? `${statusLabel[status]()}, ${m.progress_status_fragile()}` : statusLabel[status]()
	);
</script>

<!--
	@component
	A skill status as a shape, with its word beside it when `word` is set (09, "Skills"). The
	shapes are in StatusGlyph; this places them in an svg of their own.
-->
<span class={['node', className]} data-size={size} data-status={status}>
	<svg
		viewBox="0 0 48 48"
		role={word ? undefined : 'img'}
		aria-label={word ? undefined : name}
		aria-hidden={word ? 'true' : undefined}
		focusable="false"
	>
		<StatusGlyph {status} {fragile} {progress} />
	</svg>
	{#if word}<span class="word">{name}</span>{/if}
</span>

<style>
	.node {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
		vertical-align: middle;
	}

	svg {
		flex: none;
		width: 2rem;
		height: 2rem;
		overflow: visible;
	}

	[data-size='sm'] svg {
		width: 1.5rem;
		height: 1.5rem;
	}

	[data-size='lg'] svg {
		width: 4rem;
		height: 4rem;
	}

	.word {
		font-weight: 600;
	}
</style>
