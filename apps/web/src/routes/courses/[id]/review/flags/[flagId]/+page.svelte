<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { resolve } from '$app/paths';
	import { pageTitle } from '#lib/brand.ts';
	import Alert from '#lib/components/Alert.svelte';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import Checkbox from '#lib/components/Checkbox.svelte';
	import Chip from '#lib/components/Chip.svelte';
	import Disclosure from '#lib/components/Disclosure.svelte';
	import Field from '#lib/components/Field.svelte';
	import Input from '#lib/components/Input.svelte';
	import Link from '#lib/components/Link.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import RadioGroup from '#lib/components/RadioGroup.svelte';
	import RenderedContent from '#lib/components/RenderedContent.svelte';
	import {
		flagKindLabel,
		flagStatusLabel,
		reviewProblemText
	} from '#lib/components/review/labels.ts';
	import Textarea from '#lib/components/Textarea.svelte';
	import { formatMoment } from '#lib/format.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const locale = getLocale();
	const flag = $derived(data.flag);
	const isAppeal = $derived(flag.kind === 'verdict_appeal');
	const moment = (iso: string) => formatMoment(iso, locale, data.timeZone, 'second');

	// The outcome that is not the current one is the likely decision of an appeal.
	let outcome = $derived(data.attempt?.outcome === 'correct' ? 'incorrect' : 'correct');
	let busy = $state(false);
	const submit: SubmitFunction = () => {
		busy = true;
		return async ({ update }) => {
			await update();
			busy = false;
		};
	};

	const outcomeWord = (value: string) =>
		value === 'correct'
			? m.study_outcome_correct()
			: value === 'incorrect'
				? m.study_outcome_incorrect()
				: value === 'partial'
					? m.study_outcome_partial()
					: m.study_outcome_inconclusive();
	const outcomeTone = (value: string) =>
		value === 'correct' ? 'correct' : value === 'incorrect' ? 'incorrect' : 'inconclusive';
</script>

<svelte:head>
	<title>{pageTitle(m.review_flag_title())}</title>
</svelte:head>

<div class="flex flex-wrap items-center gap-3">
	<PageHeader level={2} size="heading" title={m.review_flag_title()} />
	<Chip
		tone={flag.status === 'open'
			? 'inconclusive'
			: flag.status === 'accepted'
				? 'correct'
				: 'neutral'}
	>
		{flagStatusLabel[flag.status]()}
	</Chip>
	<Chip>{flagKindLabel[flag.kind]()}</Chip>
</div>
<p class="mt-2">
	<Link href={resolve('/courses/[id]/review/flags', { id: data.courseId })}>
		{m.review_back_to_flags()}
	</Link>
</p>

<div class="mt-4 grid gap-3" aria-live="polite">
	{#if form?.refusal}
		<Alert tone="error">{reviewProblemText[form.refusal]()}</Alert>
	{:else if form?.done && form.form === 'resolve'}
		<Alert tone="success">
			{form.decision === 'dismiss'
				? m.review_flag_done_dismissed()
				: form.corrected
					? m.review_flag_done_corrected()
					: m.review_flag_done_accepted()}
			{#if form.itemSuspended}{m.review_flag_done_suspended()}{/if}
		</Alert>
	{:else if form?.done && form.form === 'reinstate'}
		<Alert tone="success">{m.review_flag_done_reinstated()}</Alert>
	{/if}
</div>

<div class="mt-6 grid gap-6 lg:grid-cols-2">
	<div class="grid content-start gap-6">
		<Card as="section" aria-labelledby="note-heading">
			<h2 id="note-heading" class="text-heading">{m.review_flag_note()}</h2>
			<p class="mt-2 text-ink-muted">
				{m.review_flag_by({ learner: data.learner, when: moment(flag.createdAt) })}
			</p>
			<p class="mt-2 whitespace-pre-wrap">{flag.note || '–'}</p>
			{#if data.otherFlags > 0}
				<p class="mt-3">
					<Chip tone="inconclusive">{m.review_flag_others({ count: data.otherFlags })}</Chip>
				</p>
			{/if}
		</Card>

		<Card as="section" aria-labelledby="item-heading">
			<div class="flex flex-wrap items-center gap-3">
				<h2 id="item-heading" class="text-heading">{m.review_flag_item()}</h2>
				{#if data.item.status === 'suspended'}
					<Chip>{m.author_status_suspended()}</Chip>
				{/if}
			</div>
			<div class="mt-3">
				<RenderedContent html={data.item.promptHtml} />
			</div>
			{#if data.item.referenceHtml}
				<div class="mt-3">
					<Disclosure summary={m.study_reference()}>
						<RenderedContent html={data.item.referenceHtml} />
					</Disclosure>
				</div>
			{/if}
			<p class="mt-3">
				<Link
					href={resolve('/courses/[id]/review/templates/[templateId]', {
						id: data.courseId,
						templateId: data.item.templateId
					})}
				>
					{m.review_open_template()}
				</Link>
			</p>
		</Card>
	</div>

	<div class="grid content-start gap-6">
		{#if data.attempt}
			<Card as="section" aria-labelledby="attempt-heading">
				<h2 id="attempt-heading" class="text-heading">{m.review_flag_attempt()}</h2>
				<p class="mt-2 flex flex-wrap items-center gap-2">
					<Chip tone={outcomeTone(data.attempt.outcome)}>{outcomeWord(data.attempt.outcome)}</Chip>
					<span class="text-ink-muted">{moment(data.attempt.submittedAt)}</span>
				</p>
				{#if data.attempt.skipped}
					<p class="mt-2 text-ink-muted">{m.study_outcome_skipped()}</p>
				{:else if data.attempt.shown.length > 0}
					<ol class="mt-2 grid gap-1 font-mono">
						{#each data.attempt.shown as line, index (index)}
							<li class="break-words">{line}</li>
						{/each}
					</ol>
				{/if}
			</Card>
			<Card as="section" aria-labelledby="verdicts-heading">
				<h2 id="verdicts-heading" class="text-heading">{m.review_flag_verdicts()}</h2>
				<ol class="mt-3 grid gap-3">
					{#each data.verdicts as verdict (verdict.id)}
						<li class="rounded-control border-2 border-line p-3">
							<p class="flex flex-wrap items-center gap-2">
								<Chip tone={outcomeTone(verdict.outcome)}>{outcomeWord(verdict.outcome)}</Chip>
								<span class="font-medium">{verdict.source}</span>
								<span class="text-caption text-ink-muted">{verdict.engineVersion}</span>
							</p>
							<p class="mt-1 text-caption text-ink-muted">
								{moment(verdict.createdAt)}{#if verdict.score !== null}
									· {m.review_flag_score({
										score: verdict.score
									})}{/if}{#if verdict.firstErrorStep !== null}
									· {m.study_wrong_line({ line: verdict.firstErrorStep })}{/if}{#if verdict.reason}
									· {verdict.reason}{/if}
							</p>
						</li>
					{/each}
				</ol>
			</Card>
		{/if}

		<Card as="section" aria-labelledby="decide-heading">
			<h2 id="decide-heading" class="text-heading">{m.review_flag_decide()}</h2>
			{#if flag.status === 'open'}
				<form id="resolve" method="POST" class="mt-3 grid gap-4" use:enhance={submit}>
					{#if isAppeal}
						<RadioGroup
							legend={m.review_flag_outcome()}
							name="outcome"
							bind:value={outcome}
							options={[
								{ value: 'correct', label: m.study_outcome_correct() },
								{ value: 'incorrect', label: m.study_outcome_incorrect() }
							]}
						/>
						<Checkbox name="checkerAtFault" label={m.review_flag_checker_fault()} size="dense" />
					{/if}
					<Field label={m.review_flag_resolution_note()}>
						<Textarea name="note" rows={3} maxlength={1000} />
					</Field>
					<div class="flex flex-wrap gap-3">
						<Button type="submit" size="dense" formaction="?/accept" loading={busy}>
							{isAppeal ? m.review_flag_accept_appeal() : m.review_flag_accept()}
						</Button>
						<Button
							type="submit"
							size="dense"
							variant="secondary"
							formaction="?/dismiss"
							disabled={busy}
						>
							{m.review_flag_dismiss()}
						</Button>
					</div>
				</form>
			{:else}
				<p class="mt-2">
					{flag.resolvedAt ? m.review_flag_resolved_at({ when: moment(flag.resolvedAt) }) : ''}
				</p>
				{#if flag.resolutionNote}<p class="mt-2 whitespace-pre-wrap">{flag.resolutionNote}</p>{/if}
			{/if}
			{#if data.item.status === 'suspended'}
				<form method="POST" action="?/reinstate" class="mt-4" use:enhance={submit}>
					<Input type="hidden" name="itemId" value={data.item.id} />
					<Button type="submit" size="dense" variant="secondary" loading={busy}>
						{m.review_flag_reinstate()}
					</Button>
				</form>
			{/if}
		</Card>
	</div>
</div>
