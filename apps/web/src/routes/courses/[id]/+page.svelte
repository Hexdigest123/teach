<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { resolve } from '$app/paths';
	import { pageTitle } from '#lib/brand.ts';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import Chip from '#lib/components/Chip.svelte';
	import Dialog from '#lib/components/Dialog.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Field from '#lib/components/Field.svelte';
	import Input from '#lib/components/Input.svelte';
	import Link from '#lib/components/Link.svelte';
	import Notices from '#lib/components/Notices.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import Select from '#lib/components/Select.svelte';
	import type { Notice } from '#lib/components/types.ts';
	import {
		daysText,
		examDateText,
		kindLabel,
		roleLabel,
		statusLabel
	} from '#lib/courses/labels.ts';
	import { SUBJECT_MAX_LENGTH, TITLE_MAX_LENGTH } from '#lib/courses/limits.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import type { CourseProblem } from '#lib/server/courses/courses.ts';
	import { locales, sourceKinds } from '@teach/core';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const locale = getLocale();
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

	const examLine = $derived(
		data.examDate === null
			? null
			: `${examDateText(data.examDate, locale)}${data.daysRemaining === null ? '' : `, ${daysText(data.daysRemaining)}`}`
	);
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

<Link href={resolve('/courses')} variant="standalone">{m.courses_back()}</Link>
<PageHeader title={data.course.title} class="mt-2" />

<div class="mt-3 flex flex-wrap items-center gap-2">
	<Chip>{statusLabel[data.course.status]()}</Chip>
	{#if data.role !== 'owner'}
		<Chip icon="user">{roleLabel[data.role]()}</Chip>
	{/if}
	{#if data.course.subject !== ''}
		<Chip>{data.course.subject}</Chip>
	{/if}
	{#if examLine !== null}
		<Chip icon="calendar">{examLine}</Chip>
	{/if}
</div>

<Notices {notice} reveal class="mt-4" />

<div class="mt-6 grid gap-6">
	{#if data.sources !== null}
		<section aria-labelledby="sources-heading">
			<Card>
				<h2 id="sources-heading" class="text-heading">{m.courses_overview_sources()}</h2>
				{#if data.sources.total === 0}
					<p class="mt-3 text-ink-muted">{m.courses_overview_none()}</p>
				{:else}
					<ul class="mt-3 flex flex-wrap gap-2">
						<li>
							<Chip icon="file">{m.courses_sources_count({ count: data.sources.total })}</Chip>
						</li>
						{#each sourceKinds as kind (kind)}
							{#if data.sources.byKind[kind] > 0}
								<li><Chip>{kindLabel[kind]()}: {data.sources.byKind[kind]}</Chip></li>
							{/if}
						{/each}
						{#if data.sources.waiting > 0}
							<li>
								<Chip>{m.courses_overview_waiting({ count: data.sources.waiting })}</Chip>
							</li>
						{/if}
					</ul>
				{/if}
				<div class="mt-4">
					<Button href={resolve('/courses/[id]/sources', { id: data.course.id })} icon="upload">
						{m.courses_overview_manage()}
					</Button>
				</div>
			</Card>
		</section>
	{:else}
		<EmptyState
			title={m.courses_overview_learner_title()}
			text={m.courses_overview_learner_text()}
			icon="course"
		/>
	{/if}

	<section aria-labelledby="people-heading">
		<Card>
			<h2 id="people-heading" class="sr-only">{m.sharing_members_title()}</h2>
			<div class="flex flex-wrap gap-2">
				<Button
					variant="secondary"
					icon="users"
					href={resolve('/courses/[id]/members', { id: data.course.id })}
				>
					{m.sharing_nav_members()}
				</Button>
				<Button
					variant="secondary"
					icon="today"
					href={resolve('/courses/[id]/board', { id: data.course.id })}
				>
					{m.sharing_nav_board()}
				</Button>
				<Button
					variant="secondary"
					icon="clock"
					href={resolve('/courses/[id]/mock', { id: data.course.id })}
				>
					{m.mock_heading()}
				</Button>
				{#if data.can.statistics}
					<Button
						variant="secondary"
						icon="info"
						href={resolve('/courses/[id]/statistics', { id: data.course.id })}
					>
						{m.sharing_nav_statistics()}
					</Button>
				{/if}
			</div>
		</Card>
	</section>

	{#if data.role === 'owner'}
		<section aria-labelledby="details-heading">
			<Card>
				<h2 id="details-heading" class="text-heading">{m.courses_edit_heading()}</h2>
				<form
					method="POST"
					action="?/update"
					use:enhance={submitUpdate}
					class="mt-4 grid max-w-xl gap-4"
				>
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
					<div>
						<Button type="submit" loading={saving}>
							{saving ? m.courses_saving() : m.courses_save()}
						</Button>
					</div>
				</form>
			</Card>
		</section>

		<div>
			<Button variant="secondary" icon="archive" onclick={() => (dialogOpen = true)}>
				{archived ? m.courses_restore() : m.courses_archive()}
			</Button>
		</div>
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
