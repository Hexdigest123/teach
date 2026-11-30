<script lang="ts">
	import type { IconName } from '../icons.ts';
	import { m } from '#lib/paraglide/messages.js';
	import Button from '../Button.svelte';
	import Icon from '../Icon.svelte';
	import ProgressBar from '../ProgressBar.svelte';

	interface Props {
		/** The mode in words, next to its icon. */
		mode: string;
		note?: string;
		icon: IconName;
		total: number;
		done: number;
		/** What the bar counts, for assistive technology. */
		label: string;
		leaveLabel: string;
		onleave: () => void;
	}

	let { mode, note, icon, total, done, label, leaveLabel, onleave }: Props = $props();
</script>

<!--
	@component
	The header band of the placement and of an introduction: the way out, the mode in words and
	with an icon, and the segmented bar. No XP counter and no game element: nothing is earned per
	task here.
-->
<header class="band">
	<div class="inner">
		<Button variant="quiet" icon="close" onclick={onleave} class="leave">{leaveLabel}</Button>
		<p class="mode">
			<Icon name={icon} size="sm" />
			<span class="name">{mode}</span>
			{#if note}<span class="note">{note}</span>{/if}
		</p>
		<div class="bar"><ProgressBar {total} {done} {label} tone="accent" /></div>
		<p class="count">{m.progress_of({ done, total })}</p>
	</div>
</header>

<style>
	.band {
		background-color: var(--surface-raised);
		color: var(--ink);
		border-bottom: 2px solid var(--accent-deep);
	}

	.inner {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr) auto;
		grid-template-areas:
			'leave mode mode'
			'bar bar count';
		align-items: center;
		gap: 0.5rem 0.75rem;
		max-width: 48rem;
		margin-inline: auto;
		padding: 0.75rem 1rem;
	}

	.inner :global(.leave) {
		grid-area: leave;
		justify-self: start;
	}

	.bar {
		grid-area: bar;
	}

	.mode {
		grid-area: mode;
		display: flex;
		align-items: center;
		justify-content: flex-end;
		gap: 0.5rem;
		min-width: 0;
		font-weight: 500;
	}

	.name {
		font-weight: 800;
	}

	.note {
		color: var(--ink-muted);
	}

	.count {
		grid-area: count;
		font-variant-numeric: tabular-nums;
		font-weight: 900;
		white-space: nowrap;
	}
</style>
