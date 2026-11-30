<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { pageTitle } from '#lib/brand.ts';
	import GateReport from '#lib/components/author/GateReport.svelte';
	import {
		answerTypeLabel,
		levelLabel,
		purposeLabel,
		templateStatusLabel,
		itemStatusLabel
	} from '#lib/components/author/labels.ts';
	import { refusalText } from '#lib/components/author/problems.ts';
	import Link from '#lib/components/Link.svelte';
	import { reviewProblemText } from '#lib/components/review/labels.ts';
	import Alert from '#lib/components/Alert.svelte';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import Chip from '#lib/components/Chip.svelte';
	import Dialog from '#lib/components/Dialog.svelte';
	import Disclosure from '#lib/components/Disclosure.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { formatMoment } from '#lib/format.ts';
	import { useHydrated } from '#lib/hydrated.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { formatMath, type TemplateStatus } from '@teach/core';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const hydrated = useHydrated();
	const locale = getLocale();
	const template = $derived(data.template);

	let deciding = $state(false);
	let retireOpen = $state(false);

	const submitDecision: SubmitFunction = () => {
		deciding = true;
		return async ({ update }) => {
			await update();
			deciding = false;
			retireOpen = false;
		};
	};

	const canApprove = $derived(template.status === 'validated');
	const open = (status: TemplateStatus) => status !== 'retired';

	const tone = (status: TemplateStatus) =>
		status === 'approved' || status === 'validated'
			? 'correct'
			: status === 'rejected'
				? 'incorrect'
				: 'neutral';

	let approveForm = $state<HTMLFormElement | null>(null);
	let rejectForm = $state<HTMLFormElement | null>(null);

	// Single keys for the work of review: approve, reject, edit, next.
	function onkeydown(event: KeyboardEvent) {
		if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
		const target = event.target as HTMLElement | null;
		if (target?.closest('input, textarea, select, [contenteditable="true"], [role="combobox"]'))
			return;
		if (retireOpen) return;
		const key = event.key.toLowerCase();
		if (key === 'a' && canApprove) approveForm?.requestSubmit();
		else if (key === 'r' && open(template.status)) rejectForm?.requestSubmit();
		else if (key === 'e')
			void goto(
				resolve('/courses/[id]/author/templates/[templateId]/edit', {
					id: data.courseId,
					templateId: template.id
				})
			);
		else if (key === 'n' && data.nextId !== null)
			void goto(
				resolve('/courses/[id]/review/templates/[templateId]', {
					id: data.courseId,
					templateId: data.nextId
				})
			);
		else return;
		event.preventDefault();
	}

	const json = (value: unknown) => JSON.stringify(value, null, 2);
	const distractors = $derived(
		(template.distractors as { items?: { misconception: string; solver: string }[] } | null)
			?.items ?? []
	);
	const hints = $derived(template.hints as { rungs?: string[]; solution_md?: string } | null);
	const rubric = $derived((template.rubric as { criteria_md?: string } | null)?.criteria_md ?? '');
</script>

<svelte:window {onkeydown} />
<svelte:head>
	<title>{pageTitle(m.review_template_title())}</title>
</svelte:head>

<div class="flex flex-wrap items-center gap-3">
	<PageHeader level={2} size="heading" title={m.review_template_title()} />
	<Chip tone={tone(template.status)}>{templateStatusLabel[template.status]()}</Chip>
	<Chip>{answerTypeLabel[template.answerType]()}</Chip>
	<Link href={resolve('/courses/[id]/review/templates', { id: data.courseId })}>
		{m.review_back_to_queue()}
	</Link>
</div>
{#if Object.keys(data.variantCounts).length > 0}
	<ul class="mt-3 flex flex-wrap gap-2" aria-label={m.review_variants_by_status()}>
		{#each Object.entries(data.variantCounts) as [status, count] (status)}
			<li>
				<Chip tone={status === 'suspended' ? 'incorrect' : 'neutral'}>
					{itemStatusLabel[status as keyof typeof itemStatusLabel]?.() ?? status}: {count}
				</Chip>
			</li>
		{/each}
	</ul>
{/if}

<div class="mt-4 flex flex-wrap items-center gap-3" role="group" aria-label={m.author_actions()}>
	<form method="POST" action="?/approve" use:enhance={submitDecision} bind:this={approveForm}>
		<Button
			type="submit"
			size="dense"
			variant="secondary"
			disabled={!canApprove || deciding}
			aria-keyshortcuts="a"
		>
			{m.author_approve()}
			<kbd class="text-caption opacity-70">A</kbd>
		</Button>
	</form>
	<form method="POST" action="?/reject" use:enhance={submitDecision} bind:this={rejectForm}>
		<Button
			type="submit"
			size="dense"
			variant="secondary"
			disabled={!open(template.status) || deciding}
			aria-keyshortcuts="r"
		>
			{m.author_reject()}
			<kbd class="text-caption opacity-70">R</kbd>
		</Button>
	</form>
	{#if template.status === 'suspended'}
		<form method="POST" action="?/reinstate" use:enhance={submitDecision}>
			<Button type="submit" size="dense" disabled={deciding}>
				{m.review_template_reinstate()}
			</Button>
		</form>
	{/if}
	<Button
		size="dense"
		variant="secondary"
		aria-keyshortcuts="e"
		href={resolve('/courses/[id]/author/templates/[templateId]/edit', {
			id: data.courseId,
			templateId: template.id
		})}
	>
		{m.author_edit()}
		<kbd class="text-caption opacity-70">E</kbd>
	</Button>
	{#if data.nextId !== null}
		<Button
			size="dense"
			variant="quiet"
			aria-keyshortcuts="n"
			href={resolve('/courses/[id]/review/templates/[templateId]', {
				id: data.courseId,
				templateId: data.nextId
			})}
		>
			{m.author_next()}
			<kbd class="text-caption opacity-70">N</kbd>
		</Button>
	{/if}
	{#if template.status !== 'retired'}
		<Button
			size="dense"
			variant="quiet"
			disabled={!hydrated.current}
			onclick={() => (retireOpen = true)}
		>
			{m.author_retire()}
		</Button>
	{/if}
</div>

<div class="mt-4 grid gap-3" aria-live="polite">
	{#if form?.refusal}
		<Alert tone="error">
			{form.refusal in refusalText
				? refusalText[form.refusal as keyof typeof refusalText]()
				: reviewProblemText[form.refusal as keyof typeof reviewProblemText]()}
		</Alert>
	{:else if form?.done && form.form === 'review'}
		<Alert tone="success">{m.author_review_done()}</Alert>
	{/if}
</div>

<div class="mt-6 grid gap-8">
	{#if data.report}
		<GateReport
			report={data.report}
			ranAt={formatMoment(data.report.ran_at, locale, data.timeZone, 'second')}
		/>
	{:else}
		<section aria-labelledby="report-heading">
			<h2 id="report-heading" class="text-heading">{m.author_report_heading()}</h2>
			<Alert tone="info" class="mt-3">{m.author_report_none()}</Alert>
		</section>
	{/if}

	<section aria-labelledby="variants-heading" class="grid gap-3">
		<h2 id="variants-heading" class="text-heading">{m.author_variants_heading()}</h2>
		{#if data.variants.length === 0}
			<p class="text-ink-muted">{m.author_variants_none()}</p>
		{:else}
			<ol class="grid gap-3 lg:grid-cols-3">
				{#each data.variants as variant, index (variant.seed)}
					<li>
						<Card as="article" aria-labelledby={`variant-${index}`} class="h-full">
							<h3 id={`variant-${index}`} class="font-medium">
								{m.author_variant_n({ n: index + 1 })}
							</h3>
							<p class="mt-2 whitespace-pre-wrap">{variant.prompt}</p>
							<p class="mt-3 text-caption text-ink-muted">{m.author_variant_answer()}</p>
							<p class="font-mono break-words">{formatMath(variant.answer)}</p>
						</Card>
					</li>
				{/each}
			</ol>
		{/if}
	</section>

	<section aria-labelledby="parts-heading" class="grid gap-3">
		<h2 id="parts-heading" class="text-heading">{m.author_parts_heading()}</h2>
		<Card>
			<dl class="grid gap-x-4 gap-y-2 sm:grid-cols-[max-content_minmax(0,1fr)]">
				<dt class="text-ink-muted">{m.author_field_purpose()}</dt>
				<dd>{purposeLabel[template.purpose]()}</dd>
				<dt class="text-ink-muted">{m.author_field_level()}</dt>
				<dd>{levelLabel[template.targetLevel]()}</dd>
				<dt class="text-ink-muted">{m.author_field_expected_seconds()}</dt>
				<dd>{template.expectedSeconds}</dd>
				<dt class="text-ink-muted">{m.author_col_skill()}</dt>
				<dd>
					{#each data.skills as skill, index (index)}
						{index > 0 ? ', ' : ''}{skill.name}
					{:else}
						–
					{/each}
				</dd>
				<dt class="text-ink-muted">{m.author_field_prompt_template()}</dt>
				<dd class="whitespace-pre-wrap">{template.promptTemplateMd}</dd>
			</dl>
		</Card>
		<Disclosure summary={m.author_section_params()}>
			<pre class="overflow-x-auto font-mono text-caption">{json(template.paramSchema)}</pre>
		</Disclosure>
		<Disclosure summary={m.author_field_generator()}>
			<pre class="overflow-x-auto font-mono text-caption">{template.generatorCode}</pre>
		</Disclosure>
		<Disclosure summary={m.author_field_solver()}>
			<pre class="overflow-x-auto font-mono text-caption">{template.solverCode}</pre>
		</Disclosure>
		<Disclosure summary={m.author_section_checker()}>
			<pre class="overflow-x-auto font-mono text-caption">{json(template.checkerSpec)}</pre>
		</Disclosure>
		<Disclosure summary={m.author_section_wrong_answers()}>
			{#each distractors as item, index (index)}
				<p class="font-medium">{item.misconception}</p>
				<pre class="mb-3 overflow-x-auto font-mono text-caption">{item.solver}</pre>
			{:else}
				<p class="text-ink-muted">–</p>
			{/each}
		</Disclosure>
		{#if hints || rubric}
			<Disclosure summary={m.author_section_hints()}>
				{#each hints?.rungs ?? [] as rung, index (index)}
					<p>{index + 1}. {rung}</p>
				{/each}
				{#if hints?.solution_md}
					<p class="mt-2 whitespace-pre-wrap">{hints.solution_md}</p>
				{/if}
				{#if rubric}
					<p class="mt-2 whitespace-pre-wrap">{rubric}</p>
				{/if}
			</Disclosure>
		{/if}
	</section>
</div>

<Dialog
	bind:open={retireOpen}
	tone="destructive"
	size="dense"
	title={m.author_retire_title()}
	confirmLabel={m.author_retire()}
	cancelLabel={m.author_cancel()}
	confirmForm="retire-template"
	busy={deciding}
>
	<form id="retire-template" method="POST" action="?/retire" use:enhance={submitDecision}>
		<p>{m.author_retire_text()}</p>
	</form>
</Dialog>
