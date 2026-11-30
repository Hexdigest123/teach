<script lang="ts">
	import type { Region } from '@teach/handwriting';
	import { m } from '#lib/paraglide/messages.js';
	import Alert from '../Alert.svelte';
	import Button from '../Button.svelte';

	interface Props {
		regions: Region[];
		legible: boolean;
		active: string | null;
		onshow: (path: string | null) => void;
	}

	let { regions, legible, active, onshow }: Props = $props();

	/** The part of the answer a path stands for, as a person counts: line 2, entry 1 in row 2. */
	function name(path: string): string {
		const [kind, first, second] = path.split(':');
		if (kind === 'step') return m.handwriting_part_step({ number: Number(first) + 1 });
		if (kind === 'cell')
			return m.handwriting_part_cell({ row: Number(first) + 1, column: Number(second) + 1 });
		if (kind === 'gap') return m.handwriting_part_gap({ id: first ?? '' });
		if (kind === 'code') return m.handwriting_part_code();
		return m.handwriting_part_answer();
	}
</script>

<!--
	@component
	What the reader was not sure of, one entry per part, each with a button that frames the part
	on the photo. Nothing here says that the rest is right: the person checks all of it.
-->
{#if !legible}
	<Alert tone="warning">{m.handwriting_unreadable()}</Alert>
{:else if regions.length > 0}
	<section class="uncertain" aria-labelledby="uncertain-title">
		<h3 id="uncertain-title" class="title">
			{m.handwriting_uncertain_title({ count: regions.length })}
		</h3>
		<ul class="list">
			{#each regions as region (region.path)}
				<li class="entry">
					<span class="what">
						{name(region.path)}{region.text === '' ? '' : ': '}<code>{region.text}</code>
					</span>
					<Button
						variant="quiet"
						aria-pressed={active === region.path}
						disabled={region.box === null}
						onclick={() => onshow(active === region.path ? null : region.path)}
					>
						{m.handwriting_show_on_photo()}
					</Button>
				</li>
			{/each}
		</ul>
	</section>
{/if}

<style>
	.uncertain {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		padding: 0.75rem 1rem;
		border: 2px dashed var(--accent-deep);
		border-radius: var(--radius-control);
	}

	.title {
		margin: 0;
		font-size: 1rem;
	}

	.list {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.entry {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
	}
</style>
