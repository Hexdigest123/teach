<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { navigating } from '$app/state';
	import { resolve } from '$app/paths';
	import { pageTitle } from '#lib/brand.ts';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import Chip from '#lib/components/Chip.svelte';
	import Dialog from '#lib/components/Dialog.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Input from '#lib/components/Input.svelte';
	import Link from '#lib/components/Link.svelte';
	import Notices from '#lib/components/Notices.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import BuildNav from '#lib/components/review/BuildNav.svelte';
	import Table from '#lib/components/Table.svelte';
	import type { Notice, TableColumn } from '#lib/components/types.ts';
	import { formatBytes } from '#lib/courses/format-bytes.ts';
	import { parseLabel } from '#lib/courses/labels.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import type { PageProps } from './$types';
	import ClassifyForm from './ClassifyForm.svelte';
	import UploadForm from './UploadForm.svelte';

	let { data, form }: PageProps = $props();

	type Source = PageProps['data']['sources'][number];

	const locale = getLocale();
	const loading = $derived(navigating.to?.route.id === '/courses/[id]/sources');

	const columns: TableColumn[] = $derived([
		{ id: 'name', header: m.courses_col_name(), rowHeader: true, minWidth: '14rem' },
		{
			id: 'classify',
			header: `${m.courses_col_kind()} / ${m.courses_col_role()}`,
			minWidth: '16rem'
		},
		{ id: 'size', header: m.courses_col_size(), nowrap: true, align: 'end' },
		{ id: 'state', header: m.courses_col_state(), nowrap: true },
		{ id: 'actions', header: m.courses_col_actions(), headerHidden: true }
	]);

	const existingRoles = $derived(
		data.sources.flatMap((source) => (source.examRole === null ? [] : [source.examRole]))
	);

	const notice = $derived<Notice | null>(
		form?.form === 'classify'
			? 'problem' in form
				? { tone: 'error', text: m.courses_classify_failed() }
				: { tone: 'success', text: m.courses_classify_saved({ name: form.filename }) }
			: form?.form === 'remove'
				? 'problem' in form
					? { tone: 'error', text: m.courses_remove_failed() }
					: { tone: 'success', text: m.courses_removed({ name: form.filename }) }
				: null
	);

	const posted = $derived(
		form?.form === 'upload'
			? {
					outcomes: 'outcomes' in form ? form.outcomes : undefined,
					refusal: 'refusal' in form ? form.refusal : undefined
				}
			: null
	);

	let dialogOpen = $state(false);
	let pending = $state<Source | null>(null);
	let removing = $state(false);

	function ask(source: Source) {
		pending = source;
		dialogOpen = true;
	}

	const submitRemoval: SubmitFunction = () => {
		removing = true;
		return async ({ update }) => {
			await update();
			removing = false;
			dialogOpen = false;
		};
	};
</script>

<svelte:head>
	<title>{pageTitle(`${m.courses_sources_title()} · ${data.course.title}`)}</title>
</svelte:head>

<Link href={resolve('/courses/[id]', { id: data.course.id })} variant="standalone">
	{data.course.title}
</Link>
<PageHeader title={m.courses_sources_title()} class="mt-2" />
<BuildNav courseId={data.course.id} class="mt-4" />

<Notices {notice} reveal class="mt-4" />

<div class="mt-6 grid gap-6">
	<UploadForm
		courseId={data.course.id}
		accept={data.accept}
		limits={data.limits}
		{existingRoles}
		{posted}
	/>

	<section aria-label={m.courses_sources_title()}>
		<Card padding="none">
			<Table
				caption={m.courses_sources_caption()}
				{columns}
				rows={data.sources}
				rowKey={(source: Source) => source.id}
				density="dense"
				minWidth="48rem"
				{loading}
				loadingLabel={m.courses_sources_title()}
			>
				{#snippet cell(source: Source, column: TableColumn)}
					{#if column.id === 'name'}
						{#if source.openable}
							<Link
								href={resolve('/courses/[id]/files/[docId]', {
									id: data.course.id,
									docId: source.id
								})}
								variant="inline"
							>
								<span class="break-all">{source.filename}</span>
							</Link>
						{:else}
							<span class="break-all">{source.filename}</span>
							<Chip icon="shield" class="mt-1">{m.courses_held_back()}</Chip>
						{/if}
					{:else if column.id === 'classify'}
						<ClassifyForm documentId={source.id} kind={source.kind} examRole={source.examRole} />
					{:else if column.id === 'size'}
						{formatBytes(source.bytes, locale)}
					{:else if column.id === 'state'}
						<Chip>{parseLabel[source.parseStatus]()}</Chip>
						{#if source.openable && source.parseStatus === 'parsed'}
							<Link
								href={resolve('/courses/[id]/sources/[docId]', {
									id: data.course.id,
									docId: source.id
								})}
								variant="inline"
								class="ml-2"
							>
								{m.review_preview()}
							</Link>
						{/if}
					{:else}
						<Button variant="quiet" size="dense" icon="trash" onclick={() => ask(source)}>
							{m.courses_remove()}
						</Button>
					{/if}
				{/snippet}
				{#snippet empty()}
					<EmptyState
						title={m.courses_sources_empty_title()}
						text={m.courses_sources_empty_text()}
						icon="file"
						compact
					/>
				{/snippet}
			</Table>
		</Card>
	</section>
</div>

<Dialog
	bind:open={dialogOpen}
	tone="destructive"
	title={m.courses_remove_question({ name: pending?.filename ?? '' })}
	description={m.courses_remove_description()}
	confirmLabel={m.courses_remove()}
	cancelLabel={m.courses_cancel()}
	confirmForm="remove-form"
	busy={removing}
	size="dense"
>
	<form id="remove-form" method="POST" action="?/remove" use:enhance={submitRemoval}>
		<Input type="hidden" name="documentId" value={pending?.id ?? ''} />
	</form>
</Dialog>
