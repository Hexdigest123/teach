<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { resolve } from '$app/paths';
	import { pageTitle } from '#lib/brand.ts';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import Dialog from '#lib/components/Dialog.svelte';
	import Field from '#lib/components/Field.svelte';
	import Input from '#lib/components/Input.svelte';
	import Notices from '#lib/components/Notices.svelte';
	import ColourPicker from '#lib/components/progress/ColourPicker.svelte';
	import Select from '#lib/components/Select.svelte';
	import type { Notice } from '#lib/components/types.ts';
	import { previewAccent } from '#lib/courses/accent-preview.svelte.ts';
	import { SUBJECT_MAX_LENGTH, TITLE_MAX_LENGTH } from '#lib/courses/limits.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { CourseProblem } from '#lib/server/courses/courses.ts';
	import type { ReingestProblem } from '#lib/server/courses/reingest.ts';
	import type { SettingsProblem } from '#lib/server/progress/settings.ts';
	import { locales } from '@teach/core';
	import type { PageProps } from './$types';

	let { data, form: result }: PageProps = $props();

	// The answer of the study settings; the course details and the archive answer for themselves.
	const form = $derived(result?.form === 'settings' ? result : null);
	const courseResult = $derived(
		result?.form === 'update' || result?.form === 'archive' ? result : null
	);

	const problemText: Record<SettingsProblem, () => string> = {
		invalid_exam_date: () => m.progress_problem_exam_date(),
		exam_date_past: () => m.progress_problem_exam_date_past(),
		invalid_retention: () => m.progress_problem_retention(),
		invalid_minutes: () => m.progress_problem_minutes(),
		invalid_accent: () => m.progress_problem_accent(),
		failed: () => m.progress_problem_failed()
	};

	const problem = $derived(form && 'problem' in form ? form.problem : null);
	const refused = $derived(form && 'values' in form ? form.values : null);
	const saved = $derived(form !== null && 'saved' in form);
	const shown = $derived(refused ?? data.values);

	// The swatch shows the colour before it is saved: the colour is chosen by looking at it. The
	// banner of the course takes it too, while this page is open.
	let accent = $derived(shown.accent);
	previewAccent(() => accent);

	const notice = $derived<Notice | null>(
		problem
			? { tone: 'error', text: problemText[problem]() }
			: saved
				? { tone: 'success', text: m.progress_settings_saved() }
				: null
	);

	let saving = $state(false);
	const submit: SubmitFunction = () => {
		saving = true;
		return async ({ update }) => {
			await update({ reset: false });
			saving = false;
		};
	};

	// The details of the course, for its owner.
	const details = $derived(data.details);
	const archived = $derived(details?.status === 'archived');

	// Each language is named in itself, as in the language switch.
	const languageName: Record<string, string> = { de: 'Deutsch', en: 'English' };
	const languageOptions = locales.map((code) => ({
		value: code,
		label: languageName[code] ?? code,
		lang: code
	}));

	const courseProblemText: Record<CourseProblem, () => string> = {
		invalid_title: () => m.courses_problem_title({ max: TITLE_MAX_LENGTH }),
		invalid_subject: () => m.courses_problem_subject({ max: SUBJECT_MAX_LENGTH }),
		invalid_locale: () => m.courses_problem_locale(),
		invalid_exam_date: () => m.courses_problem_exam_date(),
		failed: () => m.courses_problem_failed()
	};

	const updateProblem = $derived(
		courseResult?.form === 'update' && 'problem' in courseResult ? courseResult.problem : null
	);
	const courseNotice = $derived<Notice | null>(
		updateProblem
			? { tone: 'error', text: courseProblemText[updateProblem]() }
			: courseResult?.form === 'archive' && 'problem' in courseResult
				? { tone: 'error', text: m.courses_archive_failed() }
				: courseResult?.form === 'update' && 'saved' in courseResult
					? { tone: 'success', text: m.courses_saved() }
					: null
	);

	const refusedDetails = $derived(
		courseResult && 'values' in courseResult ? courseResult.values : undefined
	);
	const shownDetails = $derived({
		title: updateProblem ? (refusedDetails?.title ?? '') : (details?.title ?? ''),
		subject: updateProblem ? (refusedDetails?.subject ?? '') : (details?.subject ?? ''),
		locale: (updateProblem ? refusedDetails?.locale : undefined) ?? details?.locale ?? 'en'
	});

	let savingDetails = $state(false);
	const submitDetails: SubmitFunction = () => {
		savingDetails = true;
		return async ({ update }) => {
			await update({ reset: false });
			savingDetails = false;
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

	// Re-ingesting: the title is typed in the dialog, which stays open while it does not match.
	const reingestResult = $derived(result?.form === 'reingest' ? result : null);
	const reingestProblem = $derived(
		reingestResult && 'problem' in reingestResult ? reingestResult.problem : null
	);
	const reingestProblemText: Record<Exclude<ReingestProblem, 'confirmation'>, () => string> = {
		busy: () => m.courses_reingest_problem_busy(),
		failed: () => m.courses_reingest_problem_failed()
	};
	const reingested = $derived(reingestResult !== null && 'queued' in reingestResult);
	const queueFailed = $derived(reingestResult?.queueFailed ?? 0);
	const reingestNotice = $derived<Notice | null>(
		reingestProblem === 'busy' || reingestProblem === 'failed'
			? { tone: 'error', text: reingestProblemText[reingestProblem]() }
			: reingested && queueFailed > 0
				? { tone: 'warning', text: m.courses_reingest_queue_failed({ count: queueFailed }) }
				: reingested
					? { tone: 'success', text: m.courses_reingest_done() }
					: null
	);

	let reingestOpen = $state(false);
	let reingesting = $state(false);
	let typedTitle = $state('');
	$effect(() => {
		if (!reingestOpen) typedTitle = '';
	});
	const submitReingest: SubmitFunction = () => {
		reingesting = true;
		return async ({ result: answer, update }) => {
			await update({ reset: false });
			reingesting = false;
			reingestOpen = answer.type === 'failure' && answer.data?.problem === 'confirmation';
		};
	};
</script>

<svelte:head>
	<title>
		{pageTitle(
			m.progress_page_title({ course: data.course.title, page: m.progress_nav_settings() })
		)}
	</title>
</svelte:head>

{#if details}
	<Notices notice={courseNotice} reveal />
	<section aria-labelledby="details-heading" class="mt-4">
		<Card>
			<h2 id="details-heading" class="text-heading">{m.courses_edit_heading()}</h2>
			<form method="POST" action="?/update" use:enhance={submitDetails} class="form-grid mt-4">
				<Field
					label={m.courses_field_title()}
					error={updateProblem === 'invalid_title' ? courseProblemText.invalid_title() : null}
				>
					<Input
						name="title"
						required
						maxlength={TITLE_MAX_LENGTH}
						autocomplete="off"
						value={shownDetails.title}
					/>
				</Field>
				<Field
					label={m.courses_field_subject()}
					error={updateProblem === 'invalid_subject' ? courseProblemText.invalid_subject() : null}
				>
					<Input
						name="subject"
						maxlength={SUBJECT_MAX_LENGTH}
						autocomplete="off"
						value={shownDetails.subject}
					/>
				</Field>
				<Field label={m.courses_field_language()}>
					<Select name="locale" options={languageOptions} value={shownDetails.locale} />
				</Field>
				<div class="form-actions justify-between">
					<Button type="submit" loading={savingDetails}>
						{savingDetails ? m.courses_saving() : m.courses_save()}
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

	<Notices notice={reingestNotice} reveal />
	<section aria-labelledby="reingest-heading" class="mt-8">
		<Card>
			<h2 id="reingest-heading" class="text-heading">{m.courses_reingest_heading()}</h2>
			<p class="mt-2">{m.courses_reingest_text()}</p>
			<div class="form-actions mt-4">
				<Button variant="danger" icon="refresh" onclick={() => (reingestOpen = true)}>
					{m.courses_reingest()}
				</Button>
				{#if reingested}
					<Button
						href={resolve('/courses/[id]/processing', { id: data.course.id })}
						variant="secondary"
					>
						{m.courses_reingest_follow()}
					</Button>
				{/if}
			</div>
		</Card>
	</section>

	<Dialog
		bind:open={reingestOpen}
		tone="destructive"
		size="regular"
		initialFocus="content"
		title={m.courses_reingest_question()}
		confirmLabel={m.courses_reingest_confirm()}
		cancelLabel={m.courses_cancel()}
		confirmForm="reingest-form"
		busy={reingesting}
	>
		<form
			id="reingest-form"
			method="POST"
			action="?/reingest"
			use:enhance={submitReingest}
			class="grid gap-4"
		>
			<p>{m.courses_reingest_dialog_text()}</p>
			<Field
				label={m.courses_reingest_title_label({ title: details.title })}
				error={reingestProblem === 'confirmation' ? m.courses_reingest_problem_confirmation() : null}
			>
				<Input name="title" autocomplete="off" bind:value={typedTitle} />
			</Field>
		</form>
	</Dialog>
{/if}

<Notices {notice} reveal />
<section aria-labelledby="settings-heading" class={details ? 'mt-8' : 'mt-4'}>
	<Card>
		<h2 id="settings-heading" class="text-heading">{m.progress_settings_heading()}</h2>
		<form method="POST" action="?/save" use:enhance={submit} class="form-grid mt-4">
			<Field
				label={m.progress_field_exam_date()}
				error={problem === 'invalid_exam_date' || problem === 'exam_date_past'
					? problemText[problem]()
					: null}
			>
				<Input name="examDate" type="date" value={shown.examDate} />
			</Field>
			<Field
				label={m.progress_field_retention()}
				error={problem === 'invalid_retention' ? problemText.invalid_retention() : null}
			>
				<Input
					name="retention"
					type="number"
					inputmode="numeric"
					min={data.limits.retention[0]}
					max={data.limits.retention[1]}
					step="1"
					required
					value={shown.retention}
				/>
			</Field>
			<Field
				label={m.progress_field_minutes()}
				error={problem === 'invalid_minutes' ? problemText.invalid_minutes() : null}
			>
				<Input
					name="minutes"
					type="number"
					inputmode="numeric"
					min={data.limits.minutes[0]}
					max={data.limits.minutes[1]}
					step="5"
					required
					value={shown.minutes}
				/>
			</Field>
			<ColourPicker
				bind:value={accent}
				colours={data.accents}
				error={problem === 'invalid_accent' ? problemText.invalid_accent() : null}
			/>
			<div class="form-actions">
				<Button type="submit" loading={saving}>
					{saving ? m.progress_settings_saving() : m.progress_settings_save()}
				</Button>
			</div>
		</form>
	</Card>
</section>

{#if !data.courseNav.mayManage}
	<div class="mt-6">
		<Button
			href={resolve('/courses/[id]/members', { id: data.course.id })}
			variant="secondary"
			icon="users"
		>
			{m.coursenav_people()}
		</Button>
	</div>
{/if}
