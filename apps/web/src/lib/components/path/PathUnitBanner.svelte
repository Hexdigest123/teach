<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import Button from '../Button.svelte';
	import GameGlyph from '../game/GameGlyph.svelte';
	import type { PathUnitView } from './types.ts';

	interface Props {
		unit: Pick<PathUnitView, 'id' | 'position' | 'title' | 'summary' | 'state' | 'testOut'>;
		/** The url of the action that starts a test-out, for "Jump here?". */
		testOutAction: string;
		/** The id of the heading, for the section that the banner opens. */
		id?: string;
		level?: 2 | 3;
	}

	let { unit, testOutAction, id, level = 2 }: Props = $props();
</script>

<!--
	@component
	Opens a unit of the lesson path: "Unit 3" over the title of the unit and its summary. A unit
	under way or passed is in the course colour, and a passed one carries a check; a locked unit
	is a neutral band with a padlock. A locked unit that may be tested out of offers "Jump here?",
	a form that posts `kind=test-out` and the id of the unit.
-->
<div class="banner" data-state={unit.state}>
	<div class="text">
		<p class="eyebrow">
			{#if unit.state !== 'current'}
				<GameGlyph
					name={unit.state === 'done' ? 'check' : 'lock'}
					lit={false}
					edge="currentColor"
				/>
			{/if}
			<span>{m.path_unit({ position: unit.position })}</span>
			{#if unit.state === 'done'}
				<span class="sr-only">{`, ${m.path_unit_done()}`}</span>
			{:else if unit.state === 'locked'}
				<span class="sr-only">{`, ${m.path_unit_locked()}`}</span>
			{/if}
		</p>
		<svelte:element this={`h${level}`} {id} class="title">{unit.title}</svelte:element>
		{#if unit.summary}<p class="summary">{unit.summary}</p>{/if}
	</div>
	{#if unit.state === 'locked' && unit.testOut}
		<form method="POST" action={testOutAction} class="jump">
			<input type="hidden" name="kind" value="test-out" />
			<input type="hidden" name="unit" value={unit.id} />
			<Button type="submit" variant="secondary" iconEnd="arrow-right">
				{m.path_jump()}<span class="sr-only">{` ${m.path_unit({ position: unit.position })}`}</span>
			</Button>
		</form>
	{/if}
</div>

<style>
	.banner {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem 1.5rem;
		padding: 1rem 1.25rem;
		border: 2px solid var(--course-deep);
		border-block-end-width: 5px;
		border-radius: var(--radius-card);
		background-color: var(--course);
		color: var(--course-ink);
	}

	.banner[data-state='locked'] {
		border-color: var(--line-strong);
		background-color: var(--surface-sunken);
		color: var(--ink);
	}

	.text {
		display: grid;
		gap: 0.125rem;
		min-width: min(100%, 14rem);
		flex: 1 1 20rem;
	}

	.eyebrow {
		display: flex;
		align-items: center;
		gap: 0.375rem;
		font-size: var(--text-caption);
		font-weight: 800;
		letter-spacing: 0.06em;
		text-transform: uppercase;
	}

	.banner[data-state='locked'] .eyebrow {
		color: var(--ink-muted);
	}

	.title {
		font-size: 1.375rem;
		font-weight: 800;
		line-height: 1.25;
		overflow-wrap: anywhere;
	}

	.summary {
		max-width: 60ch;
		font-weight: 500;
	}

	.jump {
		flex: none;
	}
</style>
