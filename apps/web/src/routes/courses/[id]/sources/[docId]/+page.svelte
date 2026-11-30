<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import { pageTitle } from '#lib/brand.ts';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import Chip from '#lib/components/Chip.svelte';
	import Disclosure from '#lib/components/Disclosure.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Field from '#lib/components/Field.svelte';
	import Input from '#lib/components/Input.svelte';
	import Link from '#lib/components/Link.svelte';
	import Illustration from '#lib/components/mascot/Illustration.svelte';
	import Notices from '#lib/components/Notices.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import BuildNav from '#lib/components/review/BuildNav.svelte';
	import SubNav from '#lib/components/SubNav.svelte';
	import Textarea from '#lib/components/Textarea.svelte';
	import type { Notice, SubNavItem } from '#lib/components/types.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { pageMethodLabel } from '#lib/review/labels.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const current = $derived(data.pages.find((p) => p.number === data.current));
	const index = $derived(data.pages.findIndex((p) => p.number === data.current));
	const previous = $derived(data.pages[index - 1]);
	const next = $derived(data.pages[index + 1]);
	const here = (number: number) =>
		`${resolve('/courses/[id]/sources/[docId]', { id: data.course.id, docId: data.document.id })}?page=${number}`;
	const pageItems = $derived<SubNavItem[]>(
		data.pages.map((p) => ({
			href: here(p.number),
			label: String(p.number),
			current: p.number === data.current,
			icon: p.needsReview ? 'warning' : p.corrected ? 'check' : undefined
		}))
	);
	const image = $derived(
		resolve('/courses/[id]/sources/[docId]/pages/[n]/image', {
			id: data.course.id,
			docId: data.document.id,
			n: String(data.current)
		})
	);

	// What is in the box: the stored text, until the person types. A new page starts again.
	let draft = $derived(current?.markdown ?? '');
	const changed = $derived(draft !== (current?.markdown ?? ''));

	const notice = $derived<Notice | null>(
		form?.form === 'correct'
			? 'problem' in form
				? {
						tone: 'error',
						text:
							form.problem === 'too_long'
								? m.preview_problem_too_long()
								: m.preview_problem_failed()
					}
				: {
						tone: 'success',
						text: form.queued ? m.preview_saved_queued() : m.preview_saved()
					}
			: null
	);
	const percent = (value: number) => `${Math.round(value * 100)} %`;
</script>

<svelte:head>
	<title>{pageTitle(`${data.document.filename} · ${data.course.title}`)}</title>
</svelte:head>

<Link href={resolve('/courses/[id]/sources', { id: data.course.id })} variant="standalone">
	{m.courses_sources_title()}
</Link>
<PageHeader size="heading" title={data.document.filename} class="mt-2" />
<BuildNav courseId={data.course.id} class="mt-4" />

<Notices {notice} reveal class="mt-4" />

{#if data.pages.length === 0 || current === undefined}
	<Card class="mt-6">
		<EmptyState icon="empty" title={m.preview_empty()} headingLevel={2}>
			{#snippet illustration()}<Illustration kind="empty" />{/snippet}
			{#snippet action()}
				<Button
					variant="secondary"
					href={resolve('/courses/[id]/processing', { id: data.course.id })}
				>
					{m.review_open_processing()}
				</Button>
			{/snippet}
		</EmptyState>
	</Card>
{:else}
	<div class="mt-4 flex flex-wrap items-center gap-2">
		<Chip>{m.preview_counts({ pages: data.counts.pages })}</Chip>
		{#if data.counts.needReview > 0}
			<Chip tone="inconclusive" icon="warning">
				{m.preview_need_review({ count: data.counts.needReview })}
			</Chip>
		{/if}
		{#if data.counts.corrected > 0}
			<Chip tone="correct" icon="check">
				{m.preview_corrected({ count: data.counts.corrected })}
			</Chip>
		{/if}
	</div>

	<SubNav label={m.preview_pages_label()} items={pageItems} size="dense" class="mt-4" />

	<div class="mt-4 grid gap-6 lg:grid-cols-2">
		<Card class="min-w-0">
			<h2 class="mb-3 text-heading">{m.preview_original({ number: data.current })}</h2>
			{#if current.hasImage}
				<img
					src={image}
					alt={m.preview_image_alt({ number: data.current })}
					class="page-image"
					loading="lazy"
				/>
			{:else}
				<p class="text-ink-muted">{m.preview_no_image()}</p>
			{/if}
		</Card>

		<Card class="min-w-0">
			<div class="mb-3 flex flex-wrap items-center gap-2">
				<h2 class="text-heading">{m.preview_text()}</h2>
				<Chip>{pageMethodLabel[current.method]?.() ?? current.method}</Chip>
				<Chip tone={current.confidence < 0.7 ? 'inconclusive' : 'neutral'}>
					{m.preview_confidence({ value: percent(current.confidence) })}
				</Chip>
			</div>
			<form
				method="POST"
				action="?/correct"
				use:enhance={() =>
					async ({ update }) =>
						update({ reset: false })}
			>
				<Input type="hidden" name="page" value={data.current} />
				<Field label={m.preview_text_label({ number: data.current })} labelHidden>
					<Textarea
						name="markdown"
						bind:value={draft}
						rows={18}
						class="font-mono"
						spellcheck="false"
					/>
				</Field>
				<div class="mt-3 flex flex-wrap items-center gap-2">
					<Button type="submit" icon="check" size="dense" disabled={!changed}>
						{m.preview_save()}
					</Button>
					{#if previous}
						<Button
							variant="secondary"
							size="dense"
							icon="chevron-left"
							href={here(previous.number)}
						>
							{m.preview_previous()}
						</Button>
					{/if}
					{#if next}
						<Button
							variant="secondary"
							size="dense"
							iconEnd="chevron-right"
							href={here(next.number)}
						>
							{m.preview_next()}
						</Button>
					{/if}
				</div>
			</form>
			{#if current.corrected && current.original !== null}
				<div class="mt-4">
					<Disclosure summary={m.preview_original_text()}>
						<pre class="raw">{current.original}</pre>
					</Disclosure>
				</div>
			{/if}
			{#if current.textLayer !== null && current.method !== 'text-layer'}
				<div class="mt-2">
					<Disclosure summary={m.preview_text_layer()}>
						<pre class="raw">{current.textLayer}</pre>
					</Disclosure>
				</div>
			{/if}
		</Card>
	</div>
{/if}

<style>
	.page-image {
		display: block;
		max-inline-size: 100%;
		block-size: auto;
		border: 1px solid var(--line);
		border-radius: var(--radius-control);
		background: white;
	}
	.raw {
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		font-size: var(--text-caption);
		max-block-size: 18rem;
		overflow: auto;
	}
</style>
