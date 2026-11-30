<script lang="ts">
	import type { LearnerStatus } from '@teach/core';

	interface Props {
		status: LearnerStatus;
		size?: 'md' | 'lg';
		class?: string;
	}

	let { status, size = 'md', class: className }: Props = $props();
</script>

<!--
	@component
	The node of a skill as a shape, so that the status is not told by colour alone: a dashed circle
	for a skill not started, a circle while it is learned, a diamond when it counts provisionally,
	a rounded square while it consolidates, and a gold hexagon once it is mastered. Decoration; the
	status is always written next to it.
-->
<svg
	class={['shape', className]}
	data-status={status}
	data-size={size}
	viewBox="0 0 24 24"
	aria-hidden="true"
	focusable="false"
>
	{#if status === 'unseen'}
		<circle cx="12" cy="12" r="8.5" stroke-dasharray="3.2 3.2" />
	{:else if status === 'learning'}
		<circle cx="12" cy="12" r="8.5" />
	{:else if status === 'provisional'}
		<path d="M12 3 21 12 12 21 3 12z" />
	{:else if status === 'consolidating'}
		<rect x="4" y="4" width="16" height="16" rx="4.5" />
	{:else}
		<path d="M12 2.5 20.2 7.25v9.5L12 21.5 3.8 16.75v-9.5z" />
	{/if}
</svg>

<style>
	.shape {
		display: block;
		flex: none;
		width: 1.75rem;
		height: 1.75rem;
		fill: none;
		stroke: var(--ink-muted);
		stroke-width: 2;
		stroke-linejoin: round;
		stroke-linecap: round;
	}

	.shape[data-size='lg'] {
		width: 3.5rem;
		height: 3.5rem;
	}

	.shape[data-status='learning'],
	.shape[data-status='provisional'] {
		stroke: var(--ink);
	}

	.shape[data-status='consolidating'] {
		fill: var(--surface-sunken);
		stroke: var(--ink);
	}

	.shape[data-status='mastered'] {
		fill: var(--mastered);
		stroke: var(--mastered-deep);
	}
</style>
