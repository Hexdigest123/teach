<script lang="ts">
	import { enhance } from '$app/forms';
	import { m } from '#lib/paraglide/messages.js';
	import { stageLabel, stageStateLabel } from '#lib/review/labels.ts';
	import type { Stage } from '#lib/review/stages.ts';
	import Button from '../Button.svelte';
	import Icon from '../Icon.svelte';
	import Input from '../Input.svelte';
	import ProgressBar from '../ProgressBar.svelte';

	interface Props {
		stages: Stage[];
		/** The file name of a document by its id, for the steps that work on one. */
		names: Record<string, string>;
		/** What each stage has cost so far, in millionths of a dollar. */
		costs: Record<string, number>;
		format: (micro: number) => string;
	}

	let { stages, names, costs, format }: Props = $props();

	const icon = { waiting: 'minus', running: 'loading', done: 'check', failed: 'warning' } as const;
</script>

<!--
	@component
	The stages of the pipeline as a vertical trail, drawn with the shapes of the skill path: an
	empty ring that waits, a turning one that runs with its count, a ring with a tick that is done,
	and a warning that failed with its reason and the action to try again. The shape says the
	state, so that colour is not alone in saying it.
-->
<ol class="trail">
	{#each stages as stage (stage.kind)}
		<li class="stage" data-state={stage.state} data-stage={stage.kind}>
			<span class="node" aria-hidden="true"><Icon name={icon[stage.state]} /></span>
			<div class="body">
				<div class="line">
					<h3 class="name">{stageLabel[stage.kind]()}</h3>
					<span class="state">{stageStateLabel[stage.state]()}</span>
					{#if stage.total > 0}
						<span class="count">
							{m.processing_count({ done: stage.succeeded, total: stage.total })}
						</span>
					{/if}
					{#if costs[stage.kind]}
						<span class="cost">{format(costs[stage.kind])}</span>
					{/if}
				</div>
				{#if stage.state === 'running' && stage.fraction !== undefined}
					<ProgressBar
						done={Math.round(stage.fraction * 100)}
						total={100}
						label={stageLabel[stage.kind]()}
						tone="accent"
					/>
				{/if}
				{#if stage.failures.length > 0}
					<ul class="failures">
						{#each stage.failures as failure (failure.jobRunId)}
							<li class="failure">
								<div class="what">
									<span class="file">{names[failure.entityId] ?? stageLabel[stage.kind]()}</span>
									<span class="reason">{failure.reason || m.processing_reason_unknown()}</span>
								</div>
								<form method="POST" action="?/retry" use:enhance>
									<Input type="hidden" name="jobRunId" value={failure.jobRunId} />
									<Button type="submit" variant="secondary" size="dense" icon="refresh">
										{m.processing_retry()}
									</Button>
								</form>
							</li>
						{/each}
					</ul>
				{/if}
			</div>
		</li>
	{/each}
</ol>

<style>
	.trail {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 0;
	}
	.stage {
		display: grid;
		grid-template-columns: 2.25rem minmax(0, 1fr);
		gap: 0.75rem;
		padding-block: 0.75rem;
		position: relative;
	}
	.stage:not(:last-child)::before {
		content: '';
		position: absolute;
		inset-inline-start: 1.0625rem;
		inset-block: 2.75rem -0.75rem;
		inline-size: 2px;
		background: var(--line);
	}
	.node {
		display: grid;
		place-items: center;
		inline-size: 2.25rem;
		block-size: 2.25rem;
		border-radius: 50%;
		border: 2px solid var(--line-strong);
		background: var(--surface-raised);
		color: var(--ink-muted);
	}
	[data-state='running'] .node {
		border-color: var(--accent);
		color: var(--accent-text);
	}
	[data-state='done'] .node {
		border-color: var(--accent);
		background: var(--accent-tint);
		color: var(--accent-text);
	}
	[data-state='failed'] .node {
		border-color: var(--danger-text);
		color: var(--danger-text);
	}
	[data-state='running'] .node :global(svg) {
		animation: turn 1s linear infinite;
	}
	@media (prefers-reduced-motion: reduce) {
		[data-state='running'] .node :global(svg) {
			animation: none;
		}
	}
	@keyframes turn {
		to {
			transform: rotate(360deg);
		}
	}
	.body {
		display: grid;
		gap: 0.5rem;
		min-inline-size: 0;
	}
	.line {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0.25rem 0.75rem;
	}
	.name {
		font-weight: 700;
	}
	.state,
	.count,
	.cost {
		color: var(--ink-muted);
		font-size: var(--text-caption);
	}
	.cost {
		margin-inline-start: auto;
		font-variant-numeric: tabular-nums;
	}
	.failures {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 0.5rem;
	}
	.failure {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		padding: 0.5rem 0.75rem;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-control);
	}
	.what {
		display: grid;
		min-inline-size: 0;
	}
	.file {
		font-weight: 700;
		overflow-wrap: anywhere;
	}
	.reason {
		color: var(--ink-muted);
		font-size: var(--text-caption);
		overflow-wrap: anywhere;
	}
</style>
