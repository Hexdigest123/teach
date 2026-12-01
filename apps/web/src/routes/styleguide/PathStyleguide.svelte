<script lang="ts">
	import { pathNodeKinds, type PathNodeKind, type PathNodeState } from '@teach/core';
	import PathNode from '#lib/components/path/PathNode.svelte';
	import PathSidePanel from '#lib/components/path/PathSidePanel.svelte';
	import PathTrail from '#lib/components/path/PathTrail.svelte';
	import type { PathNodeView, PathUnitView, PathView } from '#lib/components/path/types.ts';
	import { m } from '#lib/paraglide/messages.js';

	const states: PathNodeState[] = ['done', 'current', 'locked', 'preparing'];

	/** The four lessons of a skill, all in one state unless a state is given for one of them. */
	const skillNodes = (
		unitId: string,
		skillId: string,
		label: string,
		state: PathNodeState,
		override: Partial<Record<'intro' | 'practice-1' | 'practice-2' | 'check', PathNodeState>> = {}
	): PathNodeView[] =>
		(['intro', 'practice-1', 'practice-2', 'check'] as const).map((part) => ({
			key: `skill:${skillId}:${part}`,
			kind: part.startsWith('practice') ? 'practice' : (part as PathNodeKind),
			unitId,
			skillId,
			lesson: part === 'practice-1' ? 1 : part === 'practice-2' ? 2 : null,
			state: override[part] ?? state,
			label
		}));

	const unitNode = (
		unitId: string,
		kind: 'chest' | 'review',
		label: string,
		state: PathNodeState
	): PathNodeView => ({
		key: `unit:${unitId}:${kind}`,
		kind,
		unitId,
		skillId: null,
		lesson: null,
		state,
		label
	});

	const units = $derived.by((): PathUnitView[] => [
		{
			id: 'sg-u1',
			position: 1,
			title: m.path_sg_unit_1(),
			summary: m.path_sg_unit_1_summary(),
			skillIds: ['sg-sets', 'sg-count'],
			state: 'done',
			testOut: false,
			nodes: [
				...skillNodes('sg-u1', 'sg-sets', m.path_sg_skill_sets(), 'done'),
				unitNode('sg-u1', 'chest', m.path_sg_unit_1(), 'done'),
				...skillNodes('sg-u1', 'sg-count', m.path_sg_skill_count(), 'done'),
				unitNode('sg-u1', 'review', m.path_sg_unit_1(), 'done')
			]
		},
		{
			id: 'sg-u2',
			position: 2,
			title: m.path_sg_unit_2(),
			summary: m.path_sg_unit_2_summary(),
			skillIds: ['sg-parts', 'sg-compare', 'sg-add'],
			state: 'current',
			testOut: false,
			nodes: [
				...skillNodes('sg-u2', 'sg-parts', m.path_sg_skill_parts(), 'done'),
				...skillNodes('sg-u2', 'sg-compare', m.path_sg_skill_compare(), 'locked', {
					intro: 'done',
					'practice-1': 'current'
				}),
				unitNode('sg-u2', 'chest', m.path_sg_unit_2(), 'locked'),
				...skillNodes('sg-u2', 'sg-add', m.path_sg_skill_add(), 'preparing'),
				unitNode('sg-u2', 'review', m.path_sg_unit_2(), 'locked')
			]
		},
		{
			id: 'sg-u3',
			position: 3,
			title: m.path_sg_unit_3(),
			summary: null,
			skillIds: ['sg-linear'],
			state: 'locked',
			testOut: true,
			nodes: [
				...skillNodes('sg-u3', 'sg-linear', m.path_sg_skill_linear(), 'locked'),
				unitNode('sg-u3', 'chest', m.path_sg_unit_3(), 'locked'),
				unitNode('sg-u3', 'review', m.path_sg_unit_3(), 'locked')
			]
		}
	]);

	const path = $derived<PathView>({
		courseId: 'sg',
		units,
		current: 'skill:sg-compare:practice-1'
	});

	const sample = (kind: PathNodeKind, state: PathNodeState): PathNodeView => ({
		key: `sample:${kind}:${state}`,
		kind,
		unitId: 'sg-sample',
		skillId: kind === 'chest' || kind === 'review' ? null : 'sg-sample',
		lesson: kind === 'practice' ? 2 : null,
		state,
		label: kind === 'chest' || kind === 'review' ? m.path_sg_unit_2() : m.path_sg_skill_parts()
	});

	const side = {
		streak: { days: 12, litToday: false },
		exam: { date: '2027-02-15', daysRemaining: 76 },
		progress: { done: 15, total: 41 },
		practiceHref: '#path-sg-heading',
		dueCount: 7
	};

	// The style guide has nowhere to post to: its buttons look and behave, but do not leave the page.
	const stay = (event: SubmitEvent) => event.preventDefault();
</script>

<!--
	@component
	The lesson path on the style guide: every kind of node in every state, a trail of three units
	(passed, under way with a celebrated chest before it, and locked with "Jump here?"), and the
	side panel beside it on a wide screen or as a strip over it on a narrow one.
-->
<section
	aria-labelledby="path-sg-heading"
	class="mt-12"
	data-course="violet"
	data-sg-path
	onsubmit={stay}
>
	<h2 id="path-sg-heading" class="text-heading">{m.path_sg_heading()}</h2>
	<p class="mt-2 max-w-prose text-ink-muted">{m.path_sg_intro()}</p>

	<div class="gallery mt-6">
		{#each states as state (state)}
			{#each pathNodeKinds as kind (kind)}
				<PathNode node={sample(kind, state)} action="?/start" />
			{/each}
		{/each}
	</div>

	<div class="home mt-10">
		<div class="strip"><PathSidePanel variant="strip" {...side} /></div>
		<PathTrail
			{path}
			startAction="?/start"
			testOutAction="?/start"
			highlight="unit:sg-u1:chest"
			scrollOnMount={false}
			level={3}
		/>
		<div class="panel"><PathSidePanel variant="panel" {...side} /></div>
	</div>
</section>

<style>
	/* Kinds across, states down where the width allows; room above each row for a bubble. */
	.gallery {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(6rem, 1fr));
		row-gap: 3.5rem;
		align-items: end;
		justify-items: center;
		padding-block-start: 3rem;
	}

	@media (min-width: 640px) {
		.gallery {
			grid-template-columns: repeat(5, minmax(6rem, 10rem));
		}
	}

	.home {
		display: grid;
		gap: 1.5rem;
	}

	.panel {
		display: none;
	}

	@media (min-width: 1000px) {
		.home {
			grid-template-columns: minmax(0, 1fr) minmax(18rem, 22rem);
			gap: 2.5rem;
		}

		/* The panel stays in view beside the trail, as it does on the course home. */
		.panel {
			display: block;
			position: sticky;
			align-self: start;
			inset-block-start: 1rem;
		}

		.strip {
			display: none;
		}
	}
</style>
