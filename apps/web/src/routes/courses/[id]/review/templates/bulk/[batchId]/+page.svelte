<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { resolve } from '$app/paths';
	import { pageTitle } from '#lib/brand.ts';
	import { answerTypeLabel } from '#lib/components/author/labels.ts';
	import Alert from '#lib/components/Alert.svelte';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import Chip from '#lib/components/Chip.svelte';
	import Input from '#lib/components/Input.svelte';
	import Link from '#lib/components/Link.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { reviewProblemText } from '#lib/components/review/labels.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { formatMath } from '@teach/core';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	let busy = $state<string | null>(null);
	const submit =
		(name: string): SubmitFunction =>
		() => {
			busy = name;
			return async ({ update }) => {
				await update();
				busy = null;
			};
		};

	const looked = $derived(data.sample.filter((entry) => entry.looked).length);
	const back = $derived(resolve('/courses/[id]/review/templates', { id: data.courseId }));
</script>

<svelte:head>
	<title>{pageTitle(m.review_bulk_title())}</title>
</svelte:head>

<PageHeader level={2} size="heading" title={m.review_bulk_title()} />

<div class="mt-4 flex flex-wrap items-center gap-3">
	<Chip>{m.review_bulk_members({ count: data.members })}</Chip>
	<Chip tone={data.ready ? 'correct' : 'neutral'}>
		{m.review_bulk_progress({ done: looked, total: data.sample.length })}
	</Chip>
	<Link href={back}>{m.review_back_to_queue()}</Link>
</div>

<div class="mt-4 grid gap-3" aria-live="polite">
	{#if form?.refusal}
		<Alert tone="error">{reviewProblemText[form.refusal]()}</Alert>
	{:else if form?.done && 'approved' in form}
		<Alert tone="success">
			{m.review_bulk_approved({ approved: form.approved ?? 0, skipped: form.skipped ?? 0 })}
		</Alert>
	{/if}
	{#if data.problem === 'sample_failed' && !data.applied}
		<Alert tone="warning">{reviewProblemText.sample_failed()}</Alert>
	{/if}
</div>

<ol class="mt-6 grid gap-4">
	{#each data.sample as entry, index (entry.id)}
		<li>
			<Card as="article" aria-labelledby={`sample-${entry.id}`}>
				<div class="flex flex-wrap items-center gap-3">
					<h2 id={`sample-${entry.id}`} class="font-medium">
						{m.review_sample_n({ n: index + 1 })}
					</h2>
					<Chip>{answerTypeLabel[entry.answerType]()}</Chip>
					{#if entry.rejected}
						<Chip tone="incorrect">{m.review_sample_rejected()}</Chip>
					{:else if entry.looked}
						<Chip tone="correct" icon="check">{m.review_sample_looked()}</Chip>
					{/if}
					<Link
						href={resolve('/courses/[id]/review/templates/[templateId]', {
							id: data.courseId,
							templateId: entry.id
						})}
					>
						{m.review_open_template()}
					</Link>
				</div>
				<p class="mt-3 whitespace-pre-wrap text-ink-muted">{entry.promptTemplate}</p>
				<ol class="mt-3 grid gap-3 lg:grid-cols-3">
					{#each entry.variants as variant, number (variant.seed)}
						<li class="rounded-control border-2 border-line p-3">
							<p class="font-medium">{m.author_variant_n({ n: number + 1 })}</p>
							<p class="mt-1 whitespace-pre-wrap">{variant.prompt}</p>
							<p class="mt-2 text-caption text-ink-muted">{m.author_variant_answer()}</p>
							<p class="font-mono break-words">{formatMath(variant.answer)}</p>
						</li>
					{/each}
				</ol>
				{#if !data.applied && !entry.looked}
					<div class="mt-4 flex flex-wrap gap-3">
						<form method="POST" action="?/looked" use:enhance={submit(`looked-${entry.id}`)}>
							<Input type="hidden" name="templateId" value={entry.id} />
							<Button
								type="submit"
								size="dense"
								variant="secondary"
								loading={busy === `looked-${entry.id}`}
							>
								{m.review_sample_mark()}
							</Button>
						</form>
						<form method="POST" action="?/reject" use:enhance={submit(`reject-${entry.id}`)}>
							<Input type="hidden" name="templateId" value={entry.id} />
							<Button
								type="submit"
								size="dense"
								variant="quiet"
								loading={busy === `reject-${entry.id}`}
							>
								{m.author_reject()}
							</Button>
						</form>
					</div>
				{/if}
			</Card>
		</li>
	{:else}
		<li class="text-ink-muted">{m.review_bulk_none()}</li>
	{/each}
</ol>

<form method="POST" action="?/approve" class="mt-6" use:enhance={submit('approve')}>
	<Button type="submit" disabled={!data.ready || data.applied} loading={busy === 'approve'}>
		{m.review_bulk_approve({ count: data.members })}
	</Button>
</form>
