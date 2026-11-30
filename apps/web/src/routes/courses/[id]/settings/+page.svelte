<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { pageTitle } from '#lib/brand.ts';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import Field from '#lib/components/Field.svelte';
	import Input from '#lib/components/Input.svelte';
	import Notices from '#lib/components/Notices.svelte';
	import ColourPicker from '#lib/components/progress/ColourPicker.svelte';
	import CourseSections from '#lib/components/progress/CourseSections.svelte';
	import type { Notice } from '#lib/components/types.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { SettingsProblem } from '#lib/server/progress/settings.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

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
	const saved = $derived(form !== null && form !== undefined && 'saved' in form);
	const shown = $derived(refused ?? data.values);

	// The band follows the swatch before it is saved: the colour is chosen by looking at it.
	let accent = $derived(shown.accent);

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
</script>

<svelte:head>
	<title>
		{pageTitle(
			m.progress_page_title({ course: data.course.title, page: m.progress_nav_settings() })
		)}
	</title>
</svelte:head>

<CourseSections
	course={{
		id: data.course.id,
		title: data.course.title,
		accent: data.values.accent,
		examDate: data.values.examDate === '' ? null : data.values.examDate,
		daysRemaining: data.daysRemaining
	}}
	current="settings"
	{accent}
>
	<Notices {notice} reveal />
	<section aria-labelledby="settings-heading" class="mt-4">
		<Card>
			<h2 id="settings-heading" class="text-heading">{m.progress_settings_heading()}</h2>
			<form method="POST" action="?/save" use:enhance={submit} class="mt-4 grid max-w-xl gap-5">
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
				<div>
					<Button type="submit" loading={saving}>
						{saving ? m.progress_settings_saving() : m.progress_settings_save()}
					</Button>
				</div>
			</form>
		</Card>
	</section>
</CourseSections>
