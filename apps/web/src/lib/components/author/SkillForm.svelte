<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { resolve } from '$app/paths';
	import Alert from '#lib/components/Alert.svelte';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import Field from '#lib/components/Field.svelte';
	import Input from '#lib/components/Input.svelte';
	import Select from '#lib/components/Select.svelte';
	import Textarea from '#lib/components/Textarea.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { skillKinds, skillStatuses, targetLevels } from '@teach/core';
	import { levelLabel, skillKindLabel, skillStatusLabel } from './labels.ts';
	import { problemOf, refusalText, textOf, type FormResult } from './problems.ts';

	interface Props {
		courseId: string;
		values: Record<string, string | string[]>;
		form: FormResult | null | undefined;
		/** Where the form is sent; the page's own action. */
		action: string;
	}

	let { courseId, values, form, action }: Props = $props();

	const v = $derived(form?.values ?? values);
	let saving = $state(false);

	const submit: SubmitFunction = () => {
		saving = true;
		return async ({ update }) => {
			await update({ reset: false });
			saving = false;
		};
	};

	const kinds = $derived(
		skillKinds.map((kind) => ({ value: kind, label: skillKindLabel[kind]() }))
	);
	const levels = $derived(
		targetLevels.map((level) => ({ value: level, label: levelLabel[level]() }))
	);
	const statuses = $derived(
		skillStatuses.map((status) => ({ value: status, label: skillStatusLabel[status]() }))
	);
</script>

<form method="POST" {action} use:enhance={submit} class="grid gap-6">
	{#if form?.refusal}
		<Alert tone="error">{refusalText[form.refusal]()}</Alert>
	{/if}
	<Card>
		<div class="grid gap-4">
			<div class="grid gap-4 sm:grid-cols-2">
				<Field label={m.author_field_name()} error={problemOf(form, 'name')}>
					<Input
						name="name"
						size="dense"
						required
						maxlength={200}
						autocomplete="off"
						value={textOf(v, 'name')}
					/>
				</Field>
				<Field label={m.author_field_slug()} error={problemOf(form, 'slug')}>
					<Input
						name="slug"
						size="dense"
						maxlength={80}
						autocomplete="off"
						spellcheck={false}
						value={textOf(v, 'slug')}
					/>
				</Field>
			</div>
			<div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
				<Field label={m.author_field_kind()} error={problemOf(form, 'kind')}>
					<Select
						name="kind"
						size="dense"
						options={kinds}
						value={textOf(v, 'kind') || 'procedural'}
					/>
				</Field>
				<Field label={m.author_field_level()} error={problemOf(form, 'targetLevel')}>
					<Select
						name="targetLevel"
						size="dense"
						options={levels}
						value={textOf(v, 'targetLevel') || 'apply'}
					/>
				</Field>
				<Field label={m.author_field_status()} error={problemOf(form, 'status')}>
					<Select
						name="status"
						size="dense"
						options={statuses}
						value={textOf(v, 'status') || 'draft'}
					/>
				</Field>
				<Field label={m.author_field_exam_weight()} error={problemOf(form, 'examWeight')}>
					<Input
						name="examWeight"
						size="dense"
						inputmode="decimal"
						autocomplete="off"
						value={textOf(v, 'examWeight')}
					/>
				</Field>
			</div>
			<Field label={m.author_field_description()} error={problemOf(form, 'descriptionMd')}>
				<Textarea name="descriptionMd" rows={5} value={textOf(v, 'descriptionMd')} />
			</Field>
		</div>
	</Card>
	<div class="flex flex-wrap gap-3">
		<Button type="submit" size="dense" loading={saving}>{m.author_save()}</Button>
		<Button
			variant="quiet"
			size="dense"
			href={resolve('/courses/[id]/author/skills', { id: courseId })}
		>
			{m.author_cancel()}
		</Button>
	</div>
</form>
