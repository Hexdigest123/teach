<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { resolve } from '$app/paths';
	import { pageTitle } from '#lib/brand.ts';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import Dialog from '#lib/components/Dialog.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Field from '#lib/components/Field.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import Input from '#lib/components/Input.svelte';
	import Illustration from '#lib/components/mascot/Illustration.svelte';
	import Notices from '#lib/components/Notices.svelte';
	import Select from '#lib/components/Select.svelte';
	import type { Notice } from '#lib/components/types.ts';
	import { kindLabel } from '#lib/courses/labels.ts';
	import { SUBJECT_MAX_LENGTH, TITLE_MAX_LENGTH } from '#lib/courses/limits.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { CourseProblem } from '#lib/server/courses/courses.ts';
	import { locales, sourceKinds } from '@teach/core';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const archived = $derived(data.course.status === 'archived');

	// Each language is named in itself, as in the language switch.
	const languageName: Record<string, string> = { de: 'Deutsch', en: 'English' };
	const languageOptions = locales.map((code) => ({
		value: code,
		label: languageName[code] ?? code,
		lang: code
	}));

	const problemText: Record<CourseProblem, () => string> = {
		invalid_title: () => m.courses_problem_title({ max: TITLE_MAX_LENGTH }),
		invalid_subject: () => m.courses_problem_subject({ max: SUBJECT_MAX_LENGTH }),
		invalid_locale: () => m.courses_problem_locale(),
		invalid_exam_date: () => m.courses_problem_exam_date(),
		failed: () => m.courses_problem_failed()
	};

	const updateProblem = $derived(
		form?.form === 'update' && 'problem' in form ? form.problem : null
	);
	const notice = $derived<Notice | null>(
		updateProblem
			? { tone: 'error', text: problemText[updateProblem]() }
			: form?.form === 'archive' && 'problem' in form
				? { tone: 'error', text: m.courses_archive_failed() }
				: (form?.form === 'update' && 'saved' in form) || (form === null && data.saved)
					? { tone: 'success', text: m.courses_saved() }
					: null
	);

	let saving = $state(false);
	const submitUpdate: SubmitFunction = () => {
		saving = true;
		return async ({ update }) => {
			await update({ reset: false });
			saving = false;
		};
	};

	let dialogOpen = $state(false);
	let changing = $state(false);
	const submitArchive: SubmitFunction = () => {
		changing = true;
		return async ({ update }) => {
			await update({ reset: false });
			changing = false;
			dialogOpen = false;
		};
	};

	const shown = $derived({
		title: updateProblem ? (form?.values?.title ?? '') : data.course.title,
		subject: updateProblem ? (form?.values?.subject ?? '') : data.course.subject,
		locale: updateProblem ? (form?.values?.locale ?? data.course.locale) : data.course.locale,
		examDate: updateProblem ? (form?.values?.examDate ?? '') : (data.examDate ?? '')
	});
</script>

<svelte:head>
	<title>{pageTitle(data.course.title)}</title>
</svelte:head>

<Notices {notice} reveal class="mb-6" />

<div class="overview" data-owner={data.role === 'owner' || undefined}>
	{#if data.sources !== null}
		<section aria-labelledby="sources-heading">
			<Card class="h-full">
				<div class="card-head">
					<span class="disc" aria-hidden="true"><Icon name="files" /></span>
					<h2 id="sources-heading" class="text-heading">{m.courses_overview_sources()}</h2>
				</div>
				{#if data.sources.total === 0}
					<p class="mt-4 text-ink-muted">{m.courses_overview_none()}</p>
				{:else}
					<p class="mt-4 text-counter tabular-nums">{data.sources.total}</p>
					<ul class="kinds" aria-label={m.courses_sources_count({ count: data.sources.total })}>
						{#each sourceKinds as kind (kind)}
							{#if data.sources.byKind[kind] > 0}
								<li class="kind">
									<span>{kindLabel[kind]()}</span>
									<span class="bar" aria-hidden="true">
										<span
											class="fill"
											style:width={`${(data.sources.byKind[kind] / data.sources.total) * 100}%`}
										></span>
									</span>
									<span class="tabular-nums">{data.sources.byKind[kind]}</span>
								</li>
							{/if}
						{/each}
					</ul>
					{#if data.sources.waiting > 0}
						<p class="mt-3 flex items-center gap-2 text-caption text-ink-muted">
							<Icon name="clock" size="sm" />
							{m.courses_overview_waiting({ count: data.sources.waiting })}
						</p>
					{/if}
				{/if}
				<div class="mt-6">
					<Button href={resolve('/courses/[id]/sources', { id: data.course.id })} icon="upload">
						{m.courses_overview_manage()}
					</Button>
				</div>
			</Card>
		</section>
	{:else}
		<EmptyState title={m.courses_overview_learner_title()} text={m.courses_overview_learner_text()}>
			{#snippet illustration()}<Illustration kind="empty" />{/snippet}
		</EmptyState>
	{/if}

	{#if data.role === 'owner'}
		<section aria-labelledby="details-heading">
			<Card>
				<div class="card-head">
					<span class="disc" aria-hidden="true"><Icon name="edit" /></span>
					<h2 id="details-heading" class="text-heading">{m.courses_edit_heading()}</h2>
				</div>
				<form method="POST" action="?/update" use:enhance={submitUpdate} class="mt-5 grid gap-4">
					<Field
						label={m.courses_field_title()}
						error={updateProblem === 'invalid_title' ? problemText.invalid_title() : null}
					>
						<Input
							name="title"
							required
							maxlength={TITLE_MAX_LENGTH}
							autocomplete="off"
							value={shown.title}
						/>
					</Field>
					<Field
						label={m.courses_field_subject()}
						error={updateProblem === 'invalid_subject' ? problemText.invalid_subject() : null}
					>
						<Input
							name="subject"
							maxlength={SUBJECT_MAX_LENGTH}
							autocomplete="off"
							value={shown.subject}
						/>
					</Field>
					<Field label={m.courses_field_language()}>
						<Select name="locale" options={languageOptions} value={shown.locale} />
					</Field>
					<Field
						label={m.courses_field_exam_date()}
						error={updateProblem === 'invalid_exam_date' ? problemText.invalid_exam_date() : null}
					>
						<Input name="examDate" type="date" value={shown.examDate} />
					</Field>
					<div class="flex flex-wrap justify-between gap-3">
						<Button type="submit" loading={saving}>
							{saving ? m.courses_saving() : m.courses_save()}
						</Button>
						<Button variant="secondary" icon="archive" onclick={() => (dialogOpen = true)}>
							{archived ? m.courses_restore() : m.courses_archive()}
						</Button>
					</div>
				</form>
			</Card>
		</section>

		<Dialog
			bind:open={dialogOpen}
			title={archived ? m.courses_restore_question() : m.courses_archive_question()}
			description={archived ? undefined : m.courses_archive_description()}
			confirmLabel={archived ? m.courses_restore() : m.courses_archive()}
			cancelLabel={m.courses_cancel()}
			confirmForm="archive-form"
			busy={changing}
		>
			<form id="archive-form" method="POST" action="?/archive" use:enhance={submitArchive}>
				<Input type="hidden" name="archived" value={archived ? 'false' : 'true'} />
			</form>
		</Dialog>
	{/if}
</div>

<style>
	.overview {
		display: grid;
		gap: 1.5rem;
		align-items: start;
	}

	@media (min-width: 56rem) {
		.overview[data-owner] {
			grid-template-columns: minmax(0, 1fr) minmax(0, 1.25fr);
		}
	}

	.card-head {
		display: flex;
		align-items: center;
		gap: 0.75rem;
	}

	/* The picture of a card: its icon, white, in a disc of the deep shade of the course colour. */
	.disc {
		display: grid;
		flex: none;
		place-items: center;
		width: 2.75rem;
		height: 2.75rem;
		border: 2px solid color-mix(in oklab, var(--course-deep), black 30%);
		border-block-end-width: 4px;
		border-radius: 50%;
		background-color: var(--course-deep);
		color: var(--on-deep);
	}

	.kinds {
		display: grid;
		gap: 0.625rem;
		margin-block-start: 1rem;
	}

	.kind {
		display: grid;
		grid-template-columns: minmax(6rem, auto) 1fr auto;
		align-items: center;
		gap: 0.75rem;
		font-size: var(--text-caption);
		font-weight: 700;
	}

	.bar {
		height: 0.625rem;
		overflow: hidden;
		border-radius: 9999px;
		background-color: var(--course-tint);
	}

	.fill {
		display: block;
		height: 100%;
		border-radius: inherit;
		background-color: var(--course-deep);
	}
</style>
