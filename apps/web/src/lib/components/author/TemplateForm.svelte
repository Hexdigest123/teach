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
	import { paramTypes, targetLevels, templatePurposes, type AnswerType } from '@teach/core';
	import CheckerFields from './CheckerFields.svelte';
	import { answerTypeLabel, levelLabel, purposeLabel } from './labels.ts';
	import { listOf, problemOf, refusalText, rowCount, textOf, type FormResult } from './problems.ts';
	import SkillPicker from './SkillPicker.svelte';

	interface Props {
		courseId: string;
		templateId: string | null;
		answerType: AnswerType;
		skills: { id: string; name: string; slug: string }[];
		primitives: string[];
		values: Record<string, string | string[]>;
		form: FormResult | null | undefined;
	}

	let { courseId, templateId, answerType, skills, primitives, values, form }: Props = $props();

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
	const types = paramTypes.map((type) => ({ value: type, label: type }));

	const paramRows = $derived(rowCount(v, 'paramName'));
	const distractorRows = $derived(rowCount(v, 'distractorMisconception'));
	const back = $derived(
		templateId === null
			? resolve('/courses/[id]/author/templates', { id: courseId })
			: resolve('/courses/[id]/author/templates/[templateId]', { id: courseId, templateId })
	);
	const code = 'font-mono text-caption';
</script>

<form method="POST" action="?/save" use:enhance={submit} class="grid gap-6">
	<Input type="hidden" name="answerType" value={answerType} />
	{#if form?.refusal}
		<Alert tone="error">{refusalText[form.refusal]()}</Alert>
	{:else if form?.problems}
		<Alert tone="error">{m.author_form_has_problems()}</Alert>
	{/if}
	{#if templateId !== null}
		<Alert tone="info">{m.author_edit_resets_gates()}</Alert>
	{/if}

	<Card as="section" aria-labelledby="t-task">
		<h2 id="t-task" class="text-heading">{m.author_section_task()}</h2>
		<div class="mt-4 grid gap-4">
			<p class="text-caption text-ink-muted">
				{m.author_field_answer_type()}: {answerTypeLabel[answerType]()}
			</p>
			<Field label={m.author_field_prompt_template()} error={problemOf(form, 'promptTemplateMd')}>
				<Textarea
					name="promptTemplateMd"
					rows={5}
					required
					spellcheck={false}
					value={textOf(v, 'promptTemplateMd')}
				/>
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

	<Card as="section" aria-labelledby="t-params">
		<h2 id="t-params" class="text-heading">{m.author_section_params()}</h2>
		<div class="mt-4 grid gap-3">
			{#each Array.from({ length: paramRows }, (_unused, index) => index) as index (index)}
				<div class="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
					<Field
						label={m.author_field_param_name({ n: index + 1 })}
						error={problemOf(form, `paramName_${index}`)}
					>
						<Input
							name={`paramName_${index}`}
							size="dense"
							autocomplete="off"
							spellcheck={false}
							class="font-mono"
							value={textOf(v, `paramName_${index}`)}
						/>
					</Field>
					<Field
						label={m.author_field_param_type({ n: index + 1 })}
						error={problemOf(form, `paramType_${index}`)}
					>
						<Select
							name={`paramType_${index}`}
							size="dense"
							options={types}
							value={textOf(v, `paramType_${index}`) || 'integer'}
						/>
					</Field>
				</div>
			{/each}
		</div>
	</Card>

	<Card as="section" aria-labelledby="t-code">
		<h2 id="t-code" class="text-heading">{m.author_section_code()}</h2>
		<div class="mt-4 grid gap-4">
			<Field label={m.author_field_generator()} error={problemOf(form, 'generatorCode')}>
				<Textarea
					name="generatorCode"
					rows={9}
					spellcheck={false}
					class={code}
					value={textOf(v, 'generatorCode')}
				/>
			</Field>
			<Field label={m.author_field_solver()} error={problemOf(form, 'solverCode')}>
				<Textarea
					name="solverCode"
					rows={7}
					spellcheck={false}
					class={code}
					value={textOf(v, 'solverCode')}
				/>
			</Field>
		</div>
	</Card>

	<Card as="section" aria-labelledby="t-checker">
		<h2 id="t-checker" class="text-heading">{m.author_section_checker()}</h2>
		<div class="mt-4">
			<CheckerFields
				template
				{primitives}
				primitive={textOf(v, 'checkerPrimitive')}
				options={textOf(v, 'checkerOptions')}
				{form}
			/>
		</div>
	</Card>

	<Card as="section" aria-labelledby="t-wrong">
		<h2 id="t-wrong" class="text-heading">{m.author_section_wrong_answers()}</h2>
		<div class="mt-4 grid gap-5">
			{#each Array.from({ length: distractorRows }, (_unused, index) => index) as index (index)}
				<div class="grid gap-3">
					<Field
						label={m.author_field_misconception({ n: index + 1 })}
						error={problemOf(form, `distractorMisconception_${index}`)}
					>
						<Input
							name={`distractorMisconception_${index}`}
							size="dense"
							autocomplete="off"
							maxlength={200}
							value={textOf(v, `distractorMisconception_${index}`)}
						/>
					</Field>
					<Field
						label={m.author_field_distractor_solver({ n: index + 1 })}
						error={problemOf(form, `distractorSolver_${index}`)}
					>
						<Textarea
							name={`distractorSolver_${index}`}
							rows={4}
							spellcheck={false}
							class={code}
							value={textOf(v, `distractorSolver_${index}`)}
						/>
					</Field>
				</div>
			{/each}
		</div>
	</Card>

	<Card as="section" aria-labelledby="t-hints">
		<h2 id="t-hints" class="text-heading">{m.author_section_hints()}</h2>
		<div class="mt-4 grid gap-4">
			{#each [1, 2, 3] as rung (rung)}
				<Field label={m.author_field_hint({ n: rung })} error={problemOf(form, `hint_${rung}`)}>
					<Textarea name={`hint_${rung}`} rows={2} value={textOf(v, `hint_${rung}`)} />
				</Field>
			{/each}
			<Field label={m.author_field_solution()} error={problemOf(form, 'solutionMd')}>
				<Textarea name="solutionMd" rows={5} value={textOf(v, 'solutionMd')} />
			</Field>
			<Field label={m.author_field_rubric()} error={problemOf(form, 'rubricMd')}>
				<Textarea name="rubricMd" rows={3} value={textOf(v, 'rubricMd')} />
			</Field>
		</div>
	</Card>

	<div class="flex flex-wrap gap-3">
		<Button type="submit" size="dense" loading={saving}>{m.author_save()}</Button>
		<Button variant="quiet" size="dense" href={back}>{m.author_cancel()}</Button>
	</div>
</form>
