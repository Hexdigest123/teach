<script lang="ts">
	import { invalidate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { onMount } from 'svelte';
	import { pageTitle } from '#lib/brand.ts';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import Chip from '#lib/components/Chip.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Link from '#lib/components/Link.svelte';
	import Illustration from '#lib/components/mascot/Illustration.svelte';
	import Notices from '#lib/components/Notices.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import BuildNav from '#lib/components/review/BuildNav.svelte';
	import StageTrail from '#lib/components/review/StageTrail.svelte';
	import ProgressBar from '#lib/components/ProgressBar.svelte';
	import type { Notice } from '#lib/components/types.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { applyJobEvent, watchCourse } from '#lib/review/live.ts';
	import { formatCost, isBusy, stagesOf, type JobLite } from '#lib/review/stages.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const locale = getLocale();

	// The jobs on screen: what the server read, changed by the events that arrive after it.
	let live = $derived<JobLite[]>(data.jobs.map((job) => ({ ...job })));
	let streaming = $state(false);

	const stages = $derived(stagesOf(live));
	const busy = $derived(isBusy(stages));
	const names = $derived(
		Object.fromEntries(
			data.jobs.flatMap((job) => (job.name === null ? [] : [[job.entityId, job.name] as const]))
		)
	);
	const costs = $derived(data.spend.byKind);
	const format = (micro: number) => formatCost(micro, locale);

	let timer: ReturnType<typeof setTimeout> | undefined;
	/** Asks the server again, at most once in a while, however many events arrive. */
	function reload() {
		if (timer !== undefined) return;
		timer = setTimeout(() => {
			timer = undefined;
			void invalidate('app:processing');
		}, 400);
	}

	onMount(() => {
		const stop = watchCourse({
			courseId: data.course.id,
			onevent: (type, body) => {
				streaming = true;
				const next = applyJobEvent(live, type, body);
				live = next.jobs;
				if (next.reload) reload();
			},
			onerror: () => (streaming = false)
		});
		// A lost event or a closed stream must not leave the page standing still.
		const poll = setInterval(() => {
			if (busy) void invalidate('app:processing');
		}, 10_000);
		return () => {
			stop();
			clearInterval(poll);
			if (timer !== undefined) clearTimeout(timer);
		};
	});

	const budgetShare = $derived(
		data.budget === null || data.budget.limitMicroUsd === 0
			? null
			: Math.min(1, data.budget.spentMicroUsd / data.budget.limitMicroUsd)
	);
	const notice = $derived<Notice | null>(
		form?.form === 'retry'
			? 'problem' in form
				? { tone: 'error', text: m.processing_retry_failed() }
				: { tone: 'success', text: m.processing_retry_queued() }
			: null
	);
	const finished = $derived(!busy && live.length > 0);
	const failedCount = $derived(stages.reduce((sum, stage) => sum + stage.failed, 0));
</script>

<svelte:head>
	<title>{pageTitle(`${m.processing_title()} · ${data.course.title}`)}</title>
</svelte:head>

<Link href={resolve('/courses/[id]', { id: data.course.id })} variant="standalone">
	{data.course.title}
</Link>
<PageHeader size="heading" title={m.processing_title()} class="mt-2" />
<BuildNav courseId={data.course.id} class="mt-4" />

<Notices {notice} reveal class="mt-4" />

{#if live.length === 0}
	<Card class="mt-6">
		<EmptyState icon="empty" title={m.processing_empty()} headingLevel={2}>
			{#snippet illustration()}<Illustration kind="empty" />{/snippet}
			{#snippet action()}
				<Button href={resolve('/courses/[id]/sources', { id: data.course.id })} icon="upload">
					{m.processing_add_files()}
				</Button>
			{/snippet}
		</EmptyState>
	</Card>
{:else}
	<div class="mt-6 grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
		<Card>
			<div class="mb-2 flex flex-wrap items-center gap-2">
				<h2 class="text-heading">{m.processing_stages()}</h2>
				{#if busy}
					<Chip icon="loading">{streaming ? m.processing_live() : m.processing_polling()}</Chip>
				{:else if failedCount > 0}
					<Chip tone="incorrect" icon="warning">{m.processing_needs_attention()}</Chip>
				{:else}
					<Chip tone="correct" icon="check">{m.processing_finished()}</Chip>
				{/if}
			</div>
			<StageTrail {stages} {names} {costs} {format} />
		</Card>

		<div class="grid content-start gap-6">
			<Card>
				<h2 class="text-heading">{m.processing_cost()}</h2>
				<p class="mt-2 text-display tabular-nums" data-testid="cost">
					{format(data.spend.costMicroUsd)}
				</p>
				<dl class="mt-3 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1">
					<dt class="text-ink-muted">{m.processing_calls()}</dt>
					<dd class="text-end tabular-nums">{data.spend.calls}</dd>
					<dt class="text-ink-muted">{m.processing_tokens_in()}</dt>
					<dd class="text-end tabular-nums">
						{new Intl.NumberFormat(locale).format(data.spend.inputTokens)}
					</dd>
					<dt class="text-ink-muted">{m.processing_tokens_out()}</dt>
					<dd class="text-end tabular-nums">
						{new Intl.NumberFormat(locale).format(data.spend.outputTokens)}
					</dd>
				</dl>
				{#if data.budget !== null && budgetShare !== null}
					<div class="mt-4">
						<ProgressBar
							done={Math.round(budgetShare * 100)}
							total={100}
							label={m.processing_budget({
								spent: format(data.budget.spentMicroUsd),
								limit: format(data.budget.limitMicroUsd)
							})}
						/>
						<p class="mt-1 text-ink-muted">
							{m.processing_budget({
								spent: format(data.budget.spentMicroUsd),
								limit: format(data.budget.limitMicroUsd)
							})}
						</p>
					</div>
				{:else}
					<p class="mt-3 text-ink-muted">{m.processing_no_budget()}</p>
				{/if}
			</Card>

			{#if finished}
				<Card>
					<h2 class="text-heading">{m.processing_next()}</h2>
					<p class="mt-2">{m.processing_skills_found({ count: data.skills })}</p>
					{#if data.pagesToCheck > 0}
						<p class="mt-1">{m.processing_pages_to_check({ count: data.pagesToCheck })}</p>
					{/if}
					<div class="mt-3 flex flex-wrap gap-2">
						<Button
							href={resolve('/courses/[id]/review/graph', { id: data.course.id })}
							size="dense"
						>
							{m.processing_open_review()}
						</Button>
						<Button
							variant="secondary"
							size="dense"
							href={resolve('/courses/[id]/sources', { id: data.course.id })}
						>
							{m.review_nav_sources()}
						</Button>
					</div>
				</Card>
			{/if}
		</div>
	</div>
{/if}
