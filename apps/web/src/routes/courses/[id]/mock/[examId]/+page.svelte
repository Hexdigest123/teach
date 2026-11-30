<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import { pageTitle } from '#lib/brand.ts';
	import Alert from '#lib/components/Alert.svelte';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import Link from '#lib/components/Link.svelte';
	import MockResult from '#lib/components/mock/MockResult.svelte';
	import MockSitting from '#lib/components/mock/MockSitting.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import Table from '#lib/components/Table.svelte';
	import type { TableColumn } from '#lib/components/types.ts';
	import type { MockOverviewPart } from '#lib/mock/types.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	let starting = $state(false);
	const failedPart = $derived(form?.form === 'self' && 'part' in form ? form.part : null);
	const overviewColumns = $derived([
		{ id: 'task', header: m.mock_result_task(), rowHeader: true },
		{ id: 'points', header: m.mock_col_points(), align: 'end' as const, nowrap: true },
		{ id: 'grading', header: m.mock_result_judged() }
	]);
</script>

<svelte:head>
	<title>{pageTitle(m.mock_page_title({ course: data.course.title }))}</title>
</svelte:head>

{#if data.state === 'sitting'}
	<MockSitting {data} />
{:else}
	<Link href={resolve('/courses/[id]/mock', { id: data.course.id })} variant="standalone">
		{m.mock_result_back()}
	</Link>
	<PageHeader level={2} size="heading" title={data.exam.title} />

	<div class="mt-6 grid gap-6">
		{#if data.state === 'start'}
			<Card>
				<div class="grid gap-4">
					<p class="flex items-center gap-2 font-bold">
						<Icon name="shield" size="sm" />
						{m.mock_start_summary({ points: data.exam.totalPoints, count: data.exam.partCount })}
					</p>
					<ul class="grid gap-2">
						<li class="flex items-center gap-2">
							<Icon name="clock" size="sm" />
							{m.mock_start_rule_timed({ count: data.exam.durationMinutes })}
						</li>
						<li class="flex items-center gap-2">
							<Icon name="shield" size="sm" />
							{m.mock_start_rule_help()}
						</li>
						<li class="flex items-center gap-2">
							<Icon name="info" size="sm" />
							{m.mock_start_rule_once()}
						</li>
					</ul>
					{#if form?.form === 'start' && 'problem' in form}
						<Alert tone="error">{m.mock_start_failed()}</Alert>
					{/if}
					<form
						method="POST"
						action="?/start"
						use:enhance={() => {
							starting = true;
							return async ({ update }) => {
								await update();
								starting = false;
							};
						}}
					>
						<Button type="submit" loading={starting} icon="today">{m.mock_start_action()}</Button>
					</form>
				</div>
			</Card>

			{#if data.overview}
				<section aria-labelledby="overview-heading" class="grid gap-3">
					<h2 id="overview-heading" class="text-heading">{m.mock_overview_heading()}</h2>
					<Table
						caption={m.mock_overview_caption()}
						columns={overviewColumns}
						rows={data.overview}
						rowKey={(part: MockOverviewPart) => String(part.ordinal)}
					>
						{#snippet cell(part: MockOverviewPart, column: TableColumn)}
							{#if column.id === 'task'}
								{m.mock_task_heading({ n: part.ordinal })}
							{:else if column.id === 'points'}
								{part.points}
							{:else}
								{part.grading === 'self' ? m.mock_overview_self() : m.mock_overview_checker()}
							{/if}
						{/snippet}
					</Table>
				</section>
			{/if}
		{:else}
			<MockResult {data} {failedPart} />
		{/if}
	</div>
{/if}
