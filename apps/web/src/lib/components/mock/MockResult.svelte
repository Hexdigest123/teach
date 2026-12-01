<script lang="ts">
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { m } from '#lib/paraglide/messages.js';
	import type { TableColumn } from '../types.ts';
	import type { MockExamPage, ResultPart } from '#lib/mock/types.ts';
	import Alert from '../Alert.svelte';
	import Button from '../Button.svelte';
	import Card from '../Card.svelte';
	import Disclosure from '../Disclosure.svelte';
	import Field from '../Field.svelte';
	import Icon from '../Icon.svelte';
	import Input from '../Input.svelte';
	import RenderedContent from '../RenderedContent.svelte';
	import Table from '../Table.svelte';
	import BandMeter from './BandMeter.svelte';

	type Result = Extract<MockExamPage, { state: 'result' }>;

	interface Props {
		data: Result;
		/** The part whose self-assessment the server refused, if any. */
		failedPart?: string | null;
	}

	let { data, failedPart = null }: Props = $props();

	const number = (value: number) => String(Math.round(value * 100) / 100);

	const sourceText = (part: ResultPart): string => {
		switch (part.source) {
			case 'cas':
				return m.mock_source_cas();
			case 'key':
				return m.mock_source_key();
			case 'tests':
				return m.mock_source_tests();
			case 'self':
				return m.mock_source_self();
			case 'ai':
				return m.mock_source_ai();
			case 'ai+self':
				return m.mock_source_ai_self();
			default:
				return m.mock_source_none();
		}
	};

	const outcomeText: Record<ResultPart['outcome'], () => string> = {
		correct: () => m.mock_outcome_correct(),
		incorrect: () => m.mock_outcome_incorrect(),
		partial: () => m.mock_outcome_partial(),
		inconclusive: () => m.mock_outcome_inconclusive(),
		pending: () => m.mock_outcome_pending()
	};

	const columns = $derived([
		{ id: 'task', header: m.mock_result_task(), rowHeader: true },
		{ id: 'worth', header: m.mock_result_worth(), align: 'end' as const, nowrap: true },
		{ id: 'awarded', header: m.mock_result_awarded(), align: 'end' as const, nowrap: true },
		{ id: 'judged', header: m.mock_result_judged() }
	]);

	const comparison = $derived(data.comparison);
	const bandText = $derived(
		comparison === null
			? ''
			: comparison.position === 'within'
				? m.mock_band_within()
				: comparison.position === 'above'
					? m.mock_band_above({ points: number(Math.abs(comparison.outside)) })
					: m.mock_band_below({ points: number(Math.abs(comparison.outside)) })
	);
	const assessable = $derived(data.parts.filter((part) => part.selfAssessable));
	let busy = $state(false);
</script>

<!--
	@component
	The result of a sitting: the points per task with the source of each verdict, the band that
	was predicted before the exam next to the result, and the tasks with their reference
	solutions. One flat screen, with no reward on it.
-->
<div class="result">
	<section aria-labelledby="points-heading" class="block">
		<h2 id="points-heading" class="text-heading">{m.mock_result_title()}</h2>
		<p class="total">
			{m.mock_result_points({ awarded: number(data.awarded), total: number(data.total) })}
			{#if data.final}
				<span class="percent">{m.mock_result_percent({ percent: number(data.percent) })}</span>
			{/if}
		</p>
		{#if !data.final}
			<Alert tone="info">
				{m.mock_result_open({ count: data.open })}
				<form
					method="POST"
					action="?/submit"
					class="again"
					use:enhance={() => {
						busy = true;
						return async () => {
							await invalidateAll();
							busy = false;
						};
					}}
				>
					<Button variant="secondary" type="submit" loading={busy} icon="refresh">
						{m.mock_result_refresh()}
					</Button>
				</form>
			</Alert>
		{/if}

		<Table
			caption={m.mock_result_caption()}
			{columns}
			rows={data.parts}
			rowKey={(part: ResultPart) => part.id}
		>
			{#snippet cell(part: ResultPart, column: TableColumn)}
				{#if column.id === 'task'}
					{m.mock_task_heading({ n: part.ordinal })}
				{:else if column.id === 'worth'}
					{number(part.points)}
				{:else if column.id === 'awarded'}
					{part.awarded === null ? '' : number(part.awarded)}
				{:else}
					<span class="judged">
						{outcomeText[part.outcome]()}
						{#if part.source !== null}
							<span class="source">{sourceText(part)}</span>
						{/if}
					</span>
				{/if}
			{/snippet}
		</Table>
	</section>

	<section aria-labelledby="band-heading" class="block">
		<h2 id="band-heading" class="text-heading">{m.mock_band_heading()}</h2>
		<Card>
			<div class="band">
				<BandMeter
					low={data.predicted.low}
					high={data.predicted.high}
					result={data.final ? data.percent : null}
					label={m.mock_band_label()}
				/>
				<p class="line">
					{m.mock_band_predicted({ low: data.predicted.low, high: data.predicted.high })}
				</p>
				{#if data.final}
					<p class="line strong">
						{m.mock_band_result({ percent: number(data.percent) })}
						<span class="verdict">
							<Icon name={comparison?.position === 'within' ? 'check' : 'info'} size="sm" />
							{bandText}
						</span>
					</p>
				{:else}
					<p class="line">{m.mock_band_pending()}</p>
				{/if}
				{#if data.predicted.calibrated}
					<p class="muted">{m.mock_band_calibrated()}</p>
				{:else if data.predicted.sittingsNeeded !== undefined}
					<p class="muted">
						{m.mock_band_uncalibrated({
							count: data.predicted.sittings ?? 0,
							needed: data.predicted.sittingsNeeded
						})}
					</p>
				{/if}
				{#if data.predicted.thinSkills > 0}
					<p class="muted">
						{m.mock_band_thin({ count: data.predicted.thinSkills, total: data.predicted.skills })}
					</p>
				{/if}
			</div>
		</Card>
	</section>

	{#if assessable.length > 0}
		<section class="block" aria-labelledby="self-heading">
			<h2 id="self-heading" class="text-heading">{m.mock_source_self()}</h2>
			{#each assessable as part (part.id)}
				<Card>
					<!-- The reference solution is the standard: it stands above the points, open. -->
					{#if part.promptHtml || part.referenceHtml}
						<div class="standard">
							{#if part.promptHtml}
								<RenderedContent html={part.promptHtml} lang={data.course.locale} />
							{/if}
							{#if part.referenceHtml}
								<h3 class="text-heading">{m.mock_reference()}</h3>
								<RenderedContent html={part.referenceHtml} lang={data.course.locale} />
							{/if}
						</div>
					{/if}
					<form method="POST" action="?/self" class="self" use:enhance>
						<input type="hidden" name="part" value={part.id} />
						<Field
							label={m.mock_self_label({ n: part.ordinal, max: number(part.points) })}
							error={failedPart === part.id ? m.mock_self_failed() : undefined}
						>
							<Input
								name="points"
								type="number"
								min="0"
								max={part.points}
								step="0.25"
								inputmode="decimal"
								value={part.selfPoints ?? ''}
								required
							/>
						</Field>
						<Button type="submit" variant="secondary">{m.mock_self_save()}</Button>
					</form>
				</Card>
			{/each}
		</section>
	{/if}

	<section class="block" aria-labelledby="tasks-heading">
		<h2 id="tasks-heading" class="text-heading">{m.mock_details()}</h2>
		{#each data.parts as part (part.id)}
			<Disclosure summary={m.mock_task_heading({ n: part.ordinal })}>
				<div class="detail">
					{#if part.promptHtml}
						<RenderedContent html={part.promptHtml} lang={data.course.locale} />
					{/if}
					{#if part.referenceHtml}
						<h3 class="text-heading">{m.mock_reference()}</h3>
						<RenderedContent html={part.referenceHtml} lang={data.course.locale} />
					{/if}
				</div>
			</Disclosure>
		{/each}
	</section>
</div>

<style>
	.result {
		display: flex;
		flex-direction: column;
		gap: 2.5rem;
	}

	.block {
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}

	.total {
		font-size: 1.5rem;
		font-weight: 800;
		font-variant-numeric: tabular-nums;
	}

	.percent {
		margin-inline-start: 0.5rem;
		color: var(--ink-muted);
		font-weight: 600;
	}

	.again {
		margin-top: 0.75rem;
	}

	.judged {
		display: inline-flex;
		flex-wrap: wrap;
		gap: 0.25rem 0.75rem;
	}

	.source {
		color: var(--ink-muted);
	}

	.band {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}

	.line {
		font-variant-numeric: tabular-nums;
	}

	.strong {
		font-weight: 700;
	}

	.verdict {
		display: inline-flex;
		align-items: center;
		gap: 0.375rem;
		margin-inline-start: 0.75rem;
		font-weight: 500;
	}

	.muted {
		color: var(--ink-muted);
		font-size: 0.875rem;
	}

	.standard {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		margin-bottom: 1rem;
	}

	.self {
		display: flex;
		align-items: end;
		gap: 1rem;
		flex-wrap: wrap;
	}

	.detail {
		display: flex;
		flex-direction: column;
		gap: 1rem;
		padding-block: 1rem;
	}
</style>
