<script lang="ts">
	import { resolve } from '$app/paths';
	import { pageTitle } from '#lib/brand.ts';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import Chip from '#lib/components/Chip.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Illustration from '#lib/components/mascot/Illustration.svelte';
	import CourseSections from '#lib/components/progress/CourseSections.svelte';
	import ForecastChart from '#lib/components/progress/ForecastChart.svelte';
	import { statusLabel } from '#lib/components/progress/labels.ts';
	import NumbersCard from '#lib/components/progress/NumbersCard.svelte';
	import StatusNode from '#lib/components/progress/StatusNode.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { learnerStatuses } from '@teach/core';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const planned = $derived(
		data.forecast.days.some((day) => day.count > 0) || data.forecast.later > 0
	);
	const skillsPath = $derived(resolve('/courses/[id]/skills', { id: data.course.id }));
</script>

<svelte:head>
	<title>
		{pageTitle(
			m.progress_page_title({ course: data.course.title, page: m.progress_nav_progress() })
		)}
	</title>
</svelte:head>

<CourseSections course={data.course} current="progress">
	{#if data.skillCount === 0}
		<EmptyState title={m.progress_skills_empty_title()} text={m.progress_skills_empty_text()}>
			{#snippet illustration()}<Illustration kind="empty" />{/snippet}
			{#snippet action()}
				<Button href={resolve('/courses/[id]', { id: data.course.id })} variant="secondary">
					{m.progress_skills_empty_action()}
				</Button>
			{/snippet}
		</EmptyState>
	{:else}
		<div class="grid grid-cols-[minmax(0,1fr)] gap-8">
			<section aria-labelledby="numbers-heading">
				<h2 id="numbers-heading" class="text-heading">{m.progress_numbers_label()}</h2>
				<div class="mt-4 grid gap-4 md:grid-cols-3">
					<NumbersCard kind="delayed" value={data.numbers.delayed} />
					<NumbersCard kind="variants" value={data.numbers.variants} />
					<NumbersCard kind="calibration" value={data.numbers.calibration} />
				</div>
			</section>

			<section aria-labelledby="counts-heading">
				<h2 id="counts-heading" class="text-heading">{m.progress_counts_title()}</h2>
				<Card class="mt-4">
					<ul class="counts">
						{#each learnerStatuses as status (status)}
							<li>
								<a
									class="count"
									href={resolve(`/courses/[id]/skills/list?status=${status}`, {
										id: data.course.id
									})}
									aria-label={`${statusLabel[status]()}: ${data.counts[status]}`}
								>
									<StatusNode {status} size="md" />
									<span class="word">{statusLabel[status]()}</span>
									<span class="number">{data.counts[status]}</span>
								</a>
							</li>
						{/each}
					</ul>
					{#if data.fragile > 0 || data.selfAssessed > 0}
						<div class="mt-4 flex flex-wrap gap-2">
							{#if data.fragile > 0}
								<Chip icon="info">{m.progress_counts_fragile({ count: data.fragile })}</Chip>
							{/if}
							{#if data.selfAssessed > 0}
								<Chip>{m.progress_counts_self({ count: data.selfAssessed })}</Chip>
							{/if}
						</div>
					{/if}
				</Card>
			</section>

			{#if planned}
				<ForecastChart
					days={data.forecast.days}
					overdue={data.forecast.overdue}
					later={data.forecast.later}
					examDate={data.course.examDate}
				/>
			{:else}
				<EmptyState
					title={m.progress_forecast_empty_title()}
					text={m.progress_forecast_empty_text()}
					headingLevel={2}
				>
					{#snippet illustration()}<Illustration kind="empty" />{/snippet}
					{#snippet action()}
						<Button href={skillsPath} variant="secondary">{m.progress_forecast_to_skills()}</Button>
					{/snippet}
				</EmptyState>
			{/if}
		</div>
	{/if}
</CourseSections>

<style>
	.counts {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr));
		gap: 0.5rem;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.count {
		display: flex;
		align-items: center;
		gap: 0.625rem;
		min-height: 44px;
		padding: 0.375rem 0.625rem;
		border-radius: var(--radius-card);
		color: inherit;
		text-decoration: none;
	}

	.count:hover {
		background-color: var(--surface-sunken);
	}

	.word {
		flex: 1;
		font-weight: 600;
	}

	.number {
		font-weight: 800;
		font-variant-numeric: tabular-nums;
	}
</style>
