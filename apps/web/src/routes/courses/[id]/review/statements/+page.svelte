<script lang="ts">
	import { resolve } from '$app/paths';
	import { pageTitle } from '#lib/brand.ts';
	import Alert from '#lib/components/Alert.svelte';
	import Card from '#lib/components/Card.svelte';
	import Chip from '#lib/components/Chip.svelte';
	import Disclosure from '#lib/components/Disclosure.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Link from '#lib/components/Link.svelte';
	import Notices from '#lib/components/Notices.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import RenderedContent from '#lib/components/RenderedContent.svelte';
	import type { Notice } from '#lib/components/types.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { PageProps } from './$types';
	import DecisionForm from './DecisionForm.svelte';
	import { flagLabel, reasonLabel, statusLabel } from './labels.ts';

	let { data, form }: PageProps = $props();

	const notice = $derived<Notice | null>(
		form?.form === 'decide'
			? 'problem' in form
				? { tone: 'error', text: m.lean_action_failed() }
				: {
						tone: 'success',
						text: form.decision === 'approve' ? m.lean_approved() : m.lean_rejected()
					}
			: form?.form === 'again'
				? 'problem' in form
					? { tone: 'error', text: m.lean_action_failed() }
					: { tone: 'success', text: m.lean_again_queued() }
				: null
	);

	const tone = (status: string) =>
		status === 'approved' ? 'correct' : status === 'verified' ? 'accent' : 'neutral';

	const stats = $derived([
		{
			id: 'templates',
			label: m.lean_coverage_templates(),
			value: m.lean_share({
				part: data.coverage.templatesWithApproved,
				whole: data.coverage.proofTemplates
			})
		},
		{
			id: 'attempts',
			label: m.lean_coverage_attempts(),
			value: m.lean_share({
				part: data.coverage.attemptsLeanDecided,
				whole: data.coverage.proofAttempts
			})
		},
		{
			id: 'gate',
			label: m.lean_gate_label(),
			value: data.gate.counts ? m.lean_gate_counts() : m.lean_gate_does_not_count()
		}
	]);
</script>

<svelte:head>
	<title>{pageTitle(`${m.lean_title()} · ${data.course.title}`)}</title>
</svelte:head>

<Link href={resolve('/courses/[id]', { id: data.course.id })} variant="standalone">
	{data.course.title}
</Link>
<PageHeader title={m.lean_title()} class="mt-2" />

<Notices {notice} reveal class="mt-4" />

<dl class="mt-6 grid gap-3 sm:grid-cols-3" aria-label={m.lean_coverage_label()}>
	{#each stats as stat (stat.id)}
		<Card>
			<dt class="text-sm text-ink-muted">{stat.label}</dt>
			<dd class="mt-1 text-lg font-semibold">{stat.value}</dd>
		</Card>
	{/each}
</dl>

{#if data.gate.lastRun}
	<p class="mt-3 text-sm text-ink-muted">
		{data.gate.lastRun.passes
			? m.lean_golden_passed({ kernel: data.gate.lastRun.kernel })
			: m.lean_golden_failed({ kernel: data.gate.lastRun.kernel })}
	</p>
{:else}
	<p class="mt-3 text-sm text-ink-muted">{m.lean_golden_never()}</p>
{/if}

<section class="mt-6 grid gap-4" aria-label={m.lean_title()}>
	{#each data.statements as statement (statement.id)}
		<Card as="article" aria-labelledby={`statement-${statement.id}`}>
			<div class="flex flex-wrap items-center gap-2">
				<h2 id={`statement-${statement.id}`} class="text-base font-semibold">
					{m.lean_statement_heading()}
				</h2>
				<Chip
					tone={tone(statement.status)}
					icon={statement.status === 'approved' ? 'check' : undefined}
				>
					{statusLabel[statement.status]?.() ?? statement.status}
				</Chip>
				{#each statement.flags as flag (flag)}
					<Chip tone="inconclusive" icon="warning">{flagLabel(flag)}</Chip>
				{/each}
			</div>

			{#if statement.status === 'unavailable' && statement.reason}
				<Alert tone="warning" class="mt-3">{reasonLabel(statement.reason)}</Alert>
			{/if}

			<div class="mt-4 grid gap-4 md:grid-cols-2">
				<div>
					<h3 class="text-sm font-semibold text-ink-muted">{m.lean_original()}</h3>
					<RenderedContent html={statement.originalHtml} />
				</div>
				<div>
					<h3 class="text-sm font-semibold text-ink-muted">{m.lean_back_translation()}</h3>
					{#if statement.backTranslationHtml}
						<RenderedContent html={statement.backTranslationHtml} />
					{:else}
						<p class="text-ink-muted">{m.lean_no_back_translation()}</p>
					{/if}
				</div>
			</div>

			{#if statement.differences.length > 0}
				<div class="mt-4">
					<h3 class="text-sm font-semibold text-ink-muted">{m.lean_differences()}</h3>
					<ul class="mt-1 list-disc pl-5">
						{#each statement.differences as difference (difference)}
							<li>{difference}</li>
						{/each}
					</ul>
				</div>
			{/if}

			{#if statement.leanSource}
				<Disclosure summary={m.lean_source()} class="mt-4">
					<pre class="overflow-x-auto font-mono text-sm" lang="x-lean">{statement.imports
							.map((module) => `import ${module}`)
							.join('\n')}

{statement.leanSource}</pre>
					{#if statement.referenceProof}
						<h3 class="mt-3 text-sm font-semibold text-ink-muted">{m.lean_reference_proof()}</h3>
						<pre
							class="overflow-x-auto font-mono text-sm"
							lang="x-lean">{statement.referenceProof}</pre>
					{/if}
					<p class="mt-3 text-sm text-ink-muted">
						{m.lean_versions({
							lean: statement.toolchain ?? '-',
							mathlib: (statement.mathlibRev ?? '-').slice(0, 12)
						})}
					</p>
				</Disclosure>
			{/if}

			{#if statement.canDecide || statement.canAuthorAgain || statement.status === 'approved'}
				<div class="mt-4 flex flex-wrap gap-2">
					{#if statement.canDecide}
						<DecisionForm
							action="decide"
							statementId={statement.id}
							decision="approve"
							label={m.lean_approve()}
							variant="primary"
							icon="check"
						/>
					{/if}
					{#if statement.canDecide || statement.status === 'approved'}
						<DecisionForm
							action="decide"
							statementId={statement.id}
							decision="reject"
							label={statement.status === 'approved' ? m.lean_withdraw() : m.lean_reject()}
							variant="danger"
							icon="close"
						/>
					{/if}
					{#if statement.canAuthorAgain}
						<DecisionForm
							action="again"
							statementId={statement.id}
							label={m.lean_again()}
							variant="quiet"
							icon="refresh"
						/>
					{/if}
				</div>
			{/if}
		</Card>
	{:else}
		<EmptyState title={m.lean_empty_title()} icon="shield" compact />
	{/each}
</section>
