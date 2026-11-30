<script lang="ts">
	import { resolve } from '$app/paths';
	import { m } from '#lib/paraglide/messages.js';
	import Chip from '../Chip.svelte';
	import Link from '../Link.svelte';
	import SelfAssessedMarker from '../proof/SelfAssessedMarker.svelte';
	import type { PathStage } from './types.ts';
	import { mixedUpWith, type MapEdge } from './layout.ts';
	import { needsText, returnsText, statusLabel } from './labels.ts';
	import StageBanner from './StageBanner.svelte';
	import StatusNode from './StatusNode.svelte';

	interface Props {
		courseId: string;
		stages: PathStage[];
		/** The `confusable` edges, for the note under a skill. */
		edges?: MapEdge[];
		label?: string;
	}

	let { courseId, stages, edges = [], label = m.progress_path_label() }: Props = $props();

	const names = $derived(
		new Map(stages.flatMap((stage) => stage.skills.map((skill) => [skill.id, skill.name])))
	);
	const href = (skillId: string) =>
		resolve('/courses/[id]/skills/[skillId]', { id: courseId, skillId });
	// The trail winds from side to side: the offset of the n-th skill of a stage, in steps.
	const WIND = [0, 1, 2, 1, 0, -1, -2, -1];
	const shift = (index: number) => WIND[index % WIND.length];
</script>

<!--
	@component
	The skills in stages as a winding trail from the foundations to the advanced skills
	(09, "Skills"). Each stage opens with a banner in the course colour. A node says its status
	in a shape and a word; a skill whose prerequisites are not provisional yet shows a link
	"Needs X first" and no lock, because the learner may introduce it anyway. On a phone the
	trail is one column.
-->
<div class="path" role="group" aria-label={label}>
	{#each stages as group (group.stage)}
		<section class="stage" aria-labelledby={`stage-${group.stage}`}>
			<StageBanner id={`stage-${group.stage}`} title={m.progress_stage({ stage: group.stage })} />
			<ol class="trail">
				{#each group.skills as skill, index (skill.id)}
					<li class="step" style:--shift={shift(index)}>
						<a class="skill" href={href(skill.id)}>
							<StatusNode
								status={skill.status}
								fragile={skill.fragile}
								progress={skill.returnProgress}
								size="lg"
							/>
							<span class="name">{skill.name}</span>
							<span class="state">{statusLabel[skill.status]()}</span>
							{#if skill.returnsInDays !== null}
								<span class="returns">{returnsText(skill.returnsInDays)}</span>
							{/if}
						</a>
						{#if skill.selfAssessed || skill.inferred}
							<span class="marks">
								{#if skill.selfAssessed}<SelfAssessedMarker />{/if}
								{#if skill.inferred}<Chip>{m.progress_status_inferred()}</Chip>{/if}
							</span>
						{/if}
						{#if skill.needs.length > 0}
							<Link href={href(skill.needs[0].id)} variant="standalone">
								{needsText(skill.needs)}
							</Link>
						{/if}
						{#each mixedUpWith(edges, skill.id) as other (other)}
							<span class="mixed">{m.progress_mixed_up({ name: names.get(other) ?? '' })}</span>
						{/each}
					</li>
				{/each}
			</ol>
		</section>
	{/each}
</div>

<style>
	.path {
		display: grid;
		gap: 2rem;
	}

	.stage {
		display: grid;
		gap: 1rem;
	}

	.trail {
		position: relative;
		display: grid;
		justify-items: center;
		gap: 1.5rem;
		margin: 0;
		padding: 0.5rem 0;
		list-style: none;
	}

	/* The line the nodes sit on. */
	.trail::before {
		content: '';
		position: absolute;
		inset-block: 0;
		inset-inline-start: 50%;
		border-inline-start: 4px dotted var(--line-strong);
		translate: -2px 0;
	}

	.step {
		position: relative;
		display: grid;
		justify-items: center;
		gap: 0.25rem;
		max-width: 16rem;
		text-align: center;
	}

	@media (min-width: 640px) {
		.step {
			translate: calc(var(--shift) * 3.5rem) 0;
		}
	}

	.skill {
		display: grid;
		justify-items: center;
		gap: 0.25rem;
		padding: 0.5rem 0.75rem;
		border-radius: var(--radius-card);
		background-color: var(--surface);
		color: inherit;
		text-decoration: none;
	}

	.skill:hover .name {
		text-decoration: underline;
	}

	.name {
		font-weight: 700;
		overflow-wrap: anywhere;
	}

	.state {
		color: var(--ink-muted);
		font-size: var(--text-caption);
		font-weight: 600;
	}

	.returns {
		font-size: var(--text-caption);
	}

	.marks,
	.mixed,
	.step > :global(a:not(.skill)) {
		background-color: var(--surface);
	}

	.marks {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 0.25rem;
	}

	.mixed {
		padding-block-start: 0.125rem;
		border-block-start: 2px dashed var(--line-strong);
		color: var(--ink-muted);
		font-size: var(--text-caption);
	}
</style>
