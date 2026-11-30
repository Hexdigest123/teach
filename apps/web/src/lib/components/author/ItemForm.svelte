<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { resolve } from '$app/paths';
	import Alert from '#lib/components/Alert.svelte';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import Checkbox from '#lib/components/Checkbox.svelte';
	import Field from '#lib/components/Field.svelte';
	import Input from '#lib/components/Input.svelte';
	import Select from '#lib/components/Select.svelte';
	import Textarea from '#lib/components/Textarea.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { targetLevels, templatePurposes, type AnswerType } from '@teach/core';
	import CheckerFields from './CheckerFields.svelte';
	import { answerTypeLabel, levelLabel, purposeLabel } from './labels.ts';
	import { listOf, problemOf, refusalText, rowCount, textOf, type FormResult } from './problems.ts';
	import SkillPicker from './SkillPicker.svelte';

	interface Props {
		courseId: string;
		itemId?: string | null;
		answerType: AnswerType;
		skills: { id: string; name: string; slug: string }[];
		primitives: string[];
		values: Record<string, string | string[]>;
		form: FormResult | null | undefined;
	}

	let { courseId, itemId = null, answerType, skills, primitives, values, form }: Props = $props();

	const v = $derived(form?.values ?? values);
	let saving = $state(false);

	const submit: SubmitFunction = () => {
		saving = true;
		return async ({ update }) => {
			await update({ reset: false });
			saving = false;
		};
	};

	const purposes = $derived(
		templatePurposes.map((purpose) => ({ value: purpose, label: purposeLabel[purpose]() }))
	);
	const levels = $derived(
		targetLevels.map((level) => ({ value: level, label: levelLabel[level]() }))
	);

	// Choices and pieces are both a list of an id and a text.
	const listName = $derived(answerType === 'ordering' ? 'piece' : 'option');
	const listRows = $derived(rowCount(v, `${listName}Id`, 3));
	const back = $derived(resolve('/courses/[id]/author/items', { id: courseId }));
	const code = 'font-mono text-caption';
</script>

<form method="POST" action="?/save" use:enhance={submit} class="grid gap-6">
	<Input type="hidden" name="answerType" value={answerType} />
	{#if form?.refusal}
		<Alert tone="error">{refusalText[form.refusal]()}</Alert>
	{:else if form?.problems}
		<Alert tone="error">{m.author_form_has_problems()}</Alert>
	{/if}
	{#if itemId !== null}
		<Alert tone="info">{m.author_item_edit_resets()}</Alert>
	{/if}

	<Card as="section" aria-labelledby="i-task">
		<h2 id="i-task" class="text-heading">{m.author_section_task()}</h2>
		<div class="mt-4 grid gap-4">
			<p class="text-caption text-ink-muted">
				{m.author_field_answer_type()}: {answerTypeLabel[answerType]()}
			</p>
			<Field label={m.author_field_prompt()} error={problemOf(form, 'promptMd')}>
				<Textarea name="promptMd" rows={5} required value={textOf(v, 'promptMd')} />
			</Field>
			<div class="grid gap-4 sm:grid-cols-3">
				<Field label={m.author_field_purpose()} error={problemOf(form, 'purpose')}>
					<Select
						name="purpose"
						size="dense"
						options={purposes}
						value={textOf(v, 'purpose') || 'check'}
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
				<Field label={m.author_field_expected_seconds()} error={problemOf(form, 'expectedSeconds')}>
					<Input
						name="expectedSeconds"
						size="dense"
						inputmode="numeric"
						autocomplete="off"
						value={textOf(v, 'expectedSeconds') || '120'}
					/>
				</Field>
			</div>
			<SkillPicker
				{skills}
				primary={textOf(v, 'primarySkill')}
				secondary={listOf(v, 'secondarySkill')}
				{form}
			/>
		</div>
	</Card>

	{#if answerType === 'choice' || answerType === 'ordering'}
		<Card as="section" aria-labelledby="i-layout">
			<h2 id="i-layout" class="text-heading">
				{answerType === 'choice' ? m.author_section_options() : m.author_section_pieces()}
			</h2>
			<div class="mt-4 grid gap-4">
				{#each Array.from({ length: listRows }, (_unused, index) => index) as index (index)}
					<div class="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,3fr)]">
						<Field
							label={m.author_field_option_id({ n: index + 1 })}
							error={problemOf(form, `${listName}Id_${index}`)}
						>
							<Input
								name={`${listName}Id_${index}`}
								size="dense"
								autocomplete="off"
								spellcheck={false}
								maxlength={64}
								value={textOf(v, `${listName}Id_${index}`)}
							/>
						</Field>
						<Field
							label={m.author_field_option_text({ n: index + 1 })}
							error={problemOf(form, `${listName}Text_${index}`)}
						>
							<Input
								name={`${listName}Text_${index}`}
								size="dense"
								autocomplete="off"
								value={textOf(v, `${listName}Text_${index}`)}
							/>
						</Field>
					</div>
				{/each}
				{#if answerType === 'choice'}
					<Checkbox
						size="dense"
						name="multiple"
						label={m.author_field_multiple()}
						checked={textOf(v, 'multiple') === 'on'}
					/>
				{/if}
			</div>
		</Card>
	{:else if answerType === 'matrix'}
		<Card as="section" aria-labelledby="i-layout">
			<h2 id="i-layout" class="text-heading">{m.author_section_size()}</h2>
			<div class="mt-4 grid gap-4 sm:grid-cols-2">
				<Field label={m.author_field_rows()} error={problemOf(form, 'matrixRows')}>
					<Input
						name="matrixRows"
						size="dense"
						inputmode="numeric"
						value={textOf(v, 'matrixRows')}
					/>
				</Field>
				<Field label={m.author_field_columns()} error={problemOf(form, 'matrixCols')}>
					<Input
						name="matrixCols"
						size="dense"
						inputmode="numeric"
						value={textOf(v, 'matrixCols')}
					/>
				</Field>
			</div>
		</Card>
	{:else if answerType === 'gaps'}
		<Card as="section" aria-labelledby="i-layout">
			<h2 id="i-layout" class="text-heading">{m.author_section_gaps()}</h2>
			<div class="mt-4">
				<Field label={m.author_field_gaps_json()} error={problemOf(form, 'gapsJson')}>
					<Textarea
						name="gapsJson"
						rows={6}
						spellcheck={false}
						class={code}
						value={textOf(v, 'gapsJson')}
					/>
				</Field>
			</div>
		</Card>
	{:else if answerType === 'code'}
		<Card as="section" aria-labelledby="i-layout">
			<h2 id="i-layout" class="text-heading">{m.author_section_tests()}</h2>
			<div class="mt-4 grid gap-4">
				<Field label={m.author_field_entry_points()} error={problemOf(form, 'entryPoints')}>
					<Input
						name="entryPoints"
						size="dense"
						autocomplete="off"
						spellcheck={false}
						class="font-mono"
						value={textOf(v, 'entryPoints')}
					/>
				</Field>
				<Field label={m.author_field_starter_code()} error={problemOf(form, 'starterCode')}>
					<Textarea
						name="starterCode"
						rows={6}
						spellcheck={false}
						class={code}
						value={textOf(v, 'starterCode')}
					/>
				</Field>
				<Field label={m.author_field_visible_tests()} error={problemOf(form, 'visibleTests')}>
					<Textarea
						name="visibleTests"
						rows={5}
						spellcheck={false}
						class={code}
						value={textOf(v, 'visibleTests')}
					/>
				</Field>
				<Field label={m.author_field_hidden_tests()} error={problemOf(form, 'hiddenTests')}>
					<Textarea
						name="hiddenTests"
						rows={5}
						spellcheck={false}
						class={code}
						value={textOf(v, 'hiddenTests')}
					/>
				</Field>
			</div>
		</Card>
	{/if}

	<Card as="section" aria-labelledby="i-checker">
		<h2 id="i-checker" class="text-heading">{m.author_section_checker()}</h2>
		<div class="mt-4">
			<CheckerFields
				{primitives}
				primitive={textOf(v, 'checkerPrimitive')}
				options={textOf(v, 'checkerOptions')}
				{form}
			/>
		</div>
	</Card>

	<Card as="section" aria-labelledby="i-hints">
		<h2 id="i-hints" class="text-heading">{m.author_section_hints()}</h2>
		<div class="mt-4 grid gap-4">
			{#each [1, 2, 3] as rung (rung)}
				<Field label={m.author_field_hint({ n: rung })} error={problemOf(form, `hint_${rung}`)}>
					<Textarea name={`hint_${rung}`} rows={2} value={textOf(v, `hint_${rung}`)} />
				</Field>
			{/each}
			<Field label={m.author_field_solution()} error={problemOf(form, 'referenceSolutionMd')}>
				<Textarea name="referenceSolutionMd" rows={5} value={textOf(v, 'referenceSolutionMd')} />
			</Field>
		</div>
	</Card>

	<div class="flex flex-wrap gap-3">
		<Button type="submit" size="dense" loading={saving}>{m.author_save()}</Button>
		<Button variant="quiet" size="dense" href={back}>{m.author_cancel()}</Button>
	</div>
</form>
