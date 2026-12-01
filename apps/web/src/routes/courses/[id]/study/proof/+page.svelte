<script lang="ts">
	import { resolve } from '$app/paths';
	import { pageTitle } from '#lib/brand.ts';
	import { m } from '#lib/paraglide/messages.js';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import Chip from '#lib/components/Chip.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import RenderedContent from '#lib/components/RenderedContent.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const outcomes = {
		correct: () => m.study_outcome_correct(),
		incorrect: () => m.study_outcome_incorrect(),
		partial: () => m.study_outcome_partial(),
		inconclusive: () => m.study_outcome_inconclusive()
	};
</script>

<svelte:head>
	<title>{pageTitle(m.proofs_page_title({ course: data.course.title }))}</title>
</svelte:head>

<div class="screen">
	<!-- The shell around this screen holds the main landmark. -->
	<div class="content">
		<PageHeader level={2} title={m.proofs_index_heading()} />
		{#if data.tasks.length === 0}
			<EmptyState
				title={m.proofs_index_empty_title()}
				text={m.proofs_index_empty_text()}
				icon="empty"
			>
				{#snippet action()}
					<Button href={resolve('/courses/[id]', { id: data.course.id })}>
						{m.proofs_back_to_course()}
					</Button>
				{/snippet}
			</EmptyState>
		{:else}
			<ul class="tasks">
				{#each data.tasks as task (task.id)}
					<li>
						<Card>
							<RenderedContent html={task.promptHtml} lang={data.course.locale} />
							<div class="row">
								{#if task.lastOutcome}
									<Chip tone="neutral">{outcomes[task.lastOutcome]()}</Chip>
								{/if}
								<Button
									href={resolve('/courses/[id]/study/proof/[itemId]', {
										id: data.course.id,
										itemId: task.id
									})}
								>
									{m.proofs_open()}
								</Button>
							</div>
						</Card>
					</li>
				{/each}
			</ul>
		{/if}
	</div>
</div>

<style>
	.screen {
		min-height: 100dvh;
		background-color: var(--check-tint);
		color: var(--ink);
	}

	.content {
		display: flex;
		flex-direction: column;
		gap: 1.5rem;
		padding: 2rem 1rem 6rem;
	}

	/* The tasks fill the width of the page, as many side by side as fit. */
	.tasks {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 26rem), 1fr));
		gap: 1rem;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.row {
		display: flex;
		align-items: center;
		justify-content: flex-end;
		gap: 1rem;
		margin-top: 1rem;
	}
</style>
