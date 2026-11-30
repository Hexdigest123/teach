<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { pageTitle } from '#lib/brand.ts';
	import AnswerPreview from '#lib/components/author/AnswerPreview.svelte';
	import ItemForm from '#lib/components/author/ItemForm.svelte';
	import { answerTypeLabel, itemStatusLabel } from '#lib/components/author/labels.ts';
	import { refusalText } from '#lib/components/author/problems.ts';
	import Alert from '#lib/components/Alert.svelte';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import Chip from '#lib/components/Chip.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	let busy = $state(false);
	const submit: SubmitFunction = () => {
		busy = true;
		return async ({ update }) => {
			await update({ reset: false });
			busy = false;
		};
	};

	const refusal = $derived(form?.form === 'item_review' ? form.refusal : undefined);
</script>

<svelte:head>
	<title>{pageTitle(m.author_item_edit())}</title>
</svelte:head>

<div class="flex flex-wrap items-center gap-3">
	<PageHeader level={2} size="heading" title={m.author_item_edit()} />
	{#if data.status}
		<Chip tone={data.status === 'active' ? 'correct' : 'neutral'}>
			{itemStatusLabel[data.status]()}
		</Chip>
	{/if}
	{#if data.answerType}
		<Chip>{answerTypeLabel[data.answerType]()}</Chip>
	{/if}
</div>

<div class="mt-4 flex flex-wrap gap-3" role="group" aria-label={m.author_actions()}>
	{#if data.status === 'draft' || data.status === 'suspended'}
		<form method="POST" action="?/activate" use:enhance={submit}>
			<Button type="submit" size="dense" loading={busy}>{m.author_activate()}</Button>
		</form>
	{/if}
	{#if data.status && data.status !== 'retired'}
		<form method="POST" action="?/retire" use:enhance={submit}>
			<Button type="submit" size="dense" variant="secondary" disabled={busy}>
				{m.author_retire()}
			</Button>
		</form>
	{/if}
</div>

<div class="mt-4 grid gap-3" aria-live="polite">
	{#if refusal}
		<Alert tone="error">{refusalText[refusal]()}</Alert>
	{:else if form?.done}
		<Alert tone="success">{m.author_review_done()}</Alert>
	{/if}
</div>

<div class="mt-6 grid gap-8">
	{#if data.preview}
		<section aria-labelledby="preview-heading">
			<h2 id="preview-heading" class="text-heading">{m.author_preview_heading()}</h2>
			<Card class="mt-3">
				<p class="mb-4 whitespace-pre-wrap">{data.preview.promptMd}</p>
				<AnswerPreview item={data.preview} />
			</Card>
		</section>
	{/if}

	{#if data.answerType}
		<ItemForm
			courseId={data.courseId}
			itemId={data.itemId}
			answerType={data.answerType}
			skills={data.skills}
			primitives={data.primitives}
			values={data.values}
			form={form?.form === 'item' ? form : null}
		/>
	{/if}
</div>
