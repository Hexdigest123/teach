<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { resolve } from '$app/paths';
	import { pageTitle } from '#lib/brand.ts';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import Field from '#lib/components/Field.svelte';
	import Input from '#lib/components/Input.svelte';
	import Link from '#lib/components/Link.svelte';
	import Notices from '#lib/components/Notices.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import Select from '#lib/components/Select.svelte';
	import type { Notice } from '#lib/components/types.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { SUBJECT_MAX_LENGTH, TITLE_MAX_LENGTH } from '#lib/courses/limits.ts';
	import type { CourseProblem } from '#lib/server/courses/courses.ts';
	import { locales } from '@teach/core';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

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

	const problem = $derived(form?.problem ?? null);
	const notice = $derived<Notice | null>(
		problem ? { tone: 'error', text: problemText[problem]() } : null
	);

	let creating = $state(false);
	const submit: SubmitFunction = () => {
		creating = true;
		return async ({ update }) => {
			await update({ reset: false });
			creating = false;
		};
	};
</script>

<svelte:head>
	<title>{pageTitle(m.courses_new_title())}</title>
</svelte:head>

<Link href={resolve('/courses')} variant="standalone">{m.courses_back()}</Link>
<PageHeader title={m.courses_new_title()} class="mt-2" />

<Notices {notice} reveal class="mt-4" />

<Card class="mt-6">
	<form method="POST" use:enhance={submit} class="form-grid">
		<Field
			label={m.courses_field_title()}
			error={problem === 'invalid_title' ? problemText.invalid_title() : null}
		>
			<Input
				name="title"
				required
				maxlength={TITLE_MAX_LENGTH}
				autocomplete="off"
				value={form?.values?.title ?? ''}
			/>
		</Field>
		<Field
			label={m.courses_field_subject()}
			error={problem === 'invalid_subject' ? problemText.invalid_subject() : null}
		>
			<Input
				name="subject"
				maxlength={SUBJECT_MAX_LENGTH}
				autocomplete="off"
				value={form?.values?.subject ?? ''}
			/>
		</Field>
		<Field label={m.courses_field_language()}>
			<Select
				name="locale"
				options={languageOptions}
				value={form?.values?.locale ?? data.defaultLocale}
			/>
		</Field>
		<Field
			label={m.courses_field_exam_date()}
			error={problem === 'invalid_exam_date' ? problemText.invalid_exam_date() : null}
		>
			<Input name="examDate" type="date" value={form?.values?.examDate ?? ''} />
		</Field>
		<div class="form-actions">
			<Button type="submit" loading={creating}>
				{creating ? m.courses_creating() : m.courses_create()}
			</Button>
		</div>
	</form>
</Card>
