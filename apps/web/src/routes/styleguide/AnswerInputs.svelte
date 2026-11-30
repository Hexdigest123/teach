<script lang="ts">
	import CodeEditor from '#lib/components/answer/CodeEditor.svelte';
	import ChoiceInput from '#lib/components/answer/ChoiceInput.svelte';
	import GapsInput from '#lib/components/answer/GapsInput.svelte';
	import MathField from '#lib/components/answer/MathField.svelte';
	import MatrixInput from '#lib/components/answer/MatrixInput.svelte';
	import OrderingInput from '#lib/components/answer/OrderingInput.svelte';
	import SetInput from '#lib/components/answer/SetInput.svelte';
	import StepsInput from '#lib/components/answer/StepsInput.svelte';
	import type {
		ChoiceValue,
		GapPart,
		GapsValue,
		MathValue,
		MatrixValue,
		OrderingValue,
		StepsValue
	} from '#lib/components/answer/types.ts';
	import Button from '#lib/components/Button.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import ErrorState from '#lib/components/ErrorState.svelte';
	import Illustration from '#lib/components/mascot/Illustration.svelte';
	import Mascot from '#lib/components/mascot/Mascot.svelte';
	import { expressions } from '#lib/components/mascot/mascot.ts';
	import { m } from '#lib/paraglide/messages.js';

	const labels = {
		neutral: m.mascot_label_neutral,
		happy: m.mascot_label_happy,
		thinking: m.mascot_label_thinking,
		encouraging: m.mascot_label_encouraging
	};

	const states = [
		{ key: 'default', title: m.answer_sg_state_default, props: {} },
		{ key: 'error', title: m.answer_sg_state_error, props: { error: m.answer_sg_error() } },
		{ key: 'disabled', title: m.answer_sg_state_disabled, props: { disabled: true } },
		{ key: 'readonly', title: m.answer_sg_state_readonly, props: { readonly: true } }
	];

	let math: MathValue = $state({ latex: '', json: null });
	let set: MathValue = $state({ latex: '', json: null });
	let matrix: MatrixValue = $state({ cells: [] });
	let vector: MatrixValue = $state({ cells: [] });
	let steps: StepsValue = $state({ steps: [] });
	let single: ChoiceValue = $state(['b']);
	let multiple: ChoiceValue = $state([]);
	let order: OrderingValue = $state([]);
	let gaps: GapsValue = $state({});
	let code = $state('def f(x):\n    return x * x\n');

	const choices = [
		{ id: 'a', label: m.answer_sg_choice_a() },
		{ id: 'b', label: m.answer_sg_choice_b() },
		{ id: 'c', label: m.answer_sg_choice_c() },
		{ id: 'd', label: m.answer_sg_choice_d() }
	];
	const matrices = [
		{ id: 'm1', label: m.answer_sg_choice_m1() },
		{ id: 'm2', label: m.answer_sg_choice_m2() },
		{ id: 'm3', label: m.answer_sg_choice_m3(), hint: m.answer_sg_choice_m3_hint() }
	];
	const proof = [
		{ id: 's4', label: m.answer_sg_ordering_4() },
		{ id: 's1', label: m.answer_sg_ordering_1() },
		{ id: 's3', label: m.answer_sg_ordering_3() },
		{ id: 's2', label: m.answer_sg_ordering_2() }
	];
	const cloze: GapPart[] = [
		{ kind: 'text', text: m.answer_sg_gaps_1() + ' ' },
		{ kind: 'gap', id: 'g1', options: [m.answer_sg_gaps_zero(), m.answer_sg_gaps_nonzero()] },
		{ kind: 'text', text: ' ' + m.answer_sg_gaps_2() + ' ' },
		{ kind: 'gap', id: 'g2' },
		{ kind: 'text', text: ' ' + m.answer_sg_gaps_3() }
	];

	const json = (value: unknown) => JSON.stringify(value);
	const courses = ['violet', 'orange', 'teal', 'pink', 'red'] as const;
</script>

{#snippet readout(value: unknown)}
	<p class="font-mono text-caption break-all text-ink-muted" data-value>
		{m.answer_sg_value()}: {json(value)}
	</p>
{/snippet}

<section aria-labelledby="answer-heading" class="mt-12">
	<h2 id="answer-heading" class="text-heading">{m.answer_sg_heading()}</h2>

	<h3 class="mt-6 font-bold">{m.answer_sg_math()}</h3>
	<div class="mt-3 grid gap-6 sm:grid-cols-2" data-states="answer-math">
		{#each states as state (state.key)}
			<div class="grid gap-1">
				<p class="text-caption text-ink-muted">{state.title()}</p>
				<MathField
					label={m.answer_sg_math_label()}
					hint={state.key === 'default' ? m.answer_sg_math_hint() : undefined}
					bind:value={math}
					{...state.props}
				/>
			</div>
		{/each}
	</div>
	<div class="mt-2">{@render readout(math)}</div>

	<h3 class="mt-8 font-bold">{m.answer_sg_matrix()}</h3>
	<div class="mt-3 grid gap-6 sm:grid-cols-2" data-states="answer-matrix">
		<div class="grid gap-2">
			<MatrixInput legend={m.answer_sg_matrix_label()} bind:value={matrix} rows={2} columns={2} />
			{@render readout(matrix)}
		</div>
		<div class="grid gap-2">
			<MatrixInput
				legend={m.answer_sg_vector_label()}
				bind:value={vector}
				rows={3}
				vector
				error={m.answer_sg_error()}
			/>
		</div>
		<MatrixInput
			legend={m.answer_sg_matrix_label()}
			rows={2}
			columns={2}
			disabled
			resizable={false}
		/>
	</div>

	<h3 class="mt-8 font-bold">{m.answer_sg_set()}</h3>
	<div class="mt-3 grid gap-6 sm:grid-cols-2" data-states="answer-set">
		<div class="grid gap-2">
			<SetInput label={m.answer_sg_set_label()} bind:value={set} />
			{@render readout(set)}
		</div>
		<SetInput label={m.answer_sg_set_label()} error={m.answer_sg_error()} />
		<SetInput label={m.answer_sg_set_label()} disabled />
	</div>

	<h3 class="mt-8 font-bold">{m.answer_sg_steps()}</h3>
	<div class="mt-3 grid max-w-3xl gap-2" data-states="answer-steps">
		<StepsInput legend={m.answer_sg_steps_label()} bind:value={steps} initial={2} />
		{@render readout(steps)}
	</div>

	<h3 class="mt-8 font-bold">{m.answer_sg_choice()}</h3>
	<div class="mt-3 grid gap-6 sm:grid-cols-2" data-states="answer-choice">
		<div class="grid gap-2">
			<ChoiceInput
				legend={m.answer_sg_choice_single_label()}
				options={choices.map((option) =>
					option.id === 'c' ? { ...option, disabled: true } : option
				)}
				bind:value={single}
			/>
			{@render readout(single)}
		</div>
		<div class="grid gap-2">
			<ChoiceInput
				legend={m.answer_sg_choice_multiple_label()}
				options={matrices}
				mode="multiple"
				bind:value={multiple}
			/>
			{@render readout(multiple)}
		</div>
		<ChoiceInput
			legend={m.answer_sg_choice_single_label()}
			options={choices}
			error={m.answer_sg_error()}
		/>
		<ChoiceInput
			legend={m.answer_sg_choice_single_label()}
			options={choices}
			value={['b']}
			readonly
		/>
	</div>

	<h3 class="mt-8 font-bold">{m.answer_sg_ordering()}</h3>
	<div class="mt-3 grid gap-6 sm:grid-cols-2" data-states="answer-ordering">
		<div class="grid gap-2">
			<OrderingInput legend={m.answer_sg_ordering_label()} items={proof} bind:value={order} />
			{@render readout(order)}
		</div>
		<OrderingInput
			legend={m.answer_sg_ordering_label()}
			items={proof}
			error={m.answer_sg_error()}
			disabled
		/>
	</div>

	<h3 class="mt-8 font-bold">{m.answer_sg_gaps()}</h3>
	<div class="mt-3 grid max-w-3xl gap-2" data-states="answer-gaps">
		<GapsInput legend={m.answer_sg_gaps_label()} parts={cloze} bind:value={gaps} />
		{@render readout(gaps)}
	</div>

	<h3 class="mt-8 font-bold">{m.answer_sg_code()}</h3>
	<div class="mt-3 grid max-w-3xl gap-6" data-states="answer-code">
		<CodeEditor label={m.answer_sg_code_label()} bind:value={code} rows={6} />
		<CodeEditor label={m.answer_sg_code_label()} value={code} rows={3} readonly />
	</div>
</section>

<section aria-labelledby="mascot-heading" class="mt-12">
	<h2 id="mascot-heading" class="text-heading">{m.answer_sg_mascot_heading()}</h2>

	<div class="mt-4 flex flex-wrap items-end gap-6" data-states="mascot-expressions">
		{#each expressions as expression (expression)}
			<figure class="grid justify-items-center gap-1">
				<Mascot {expression} label={labels[expression]()} size="lg" />
				<figcaption class="text-caption text-ink-muted">{labels[expression]()}</figcaption>
			</figure>
		{/each}
	</div>

	<h3 class="mt-6 font-bold">{m.answer_sg_mascot_sizes()}</h3>
	<div class="mt-3 flex flex-wrap items-end gap-6" data-states="mascot-sizes">
		<Mascot expression="happy" size="sm" />
		<Mascot expression="happy" size="md" />
		<Mascot expression="happy" size="lg" />
		<Mascot expression="happy" size="xl" animated />
	</div>

	<h3 class="mt-6 font-bold">{m.answer_sg_mascot_courses()}</h3>
	<div class="mt-3 flex flex-wrap items-end gap-6" data-states="mascot-courses">
		{#each courses as course (course)}
			<div data-course={course}><Mascot expression="encouraging" size="md" /></div>
		{/each}
	</div>

	<h3 class="mt-8 font-bold">{m.answer_sg_illustrations()}</h3>
	<div class="mt-3 grid gap-4 sm:grid-cols-2" data-states="illustrations" data-course="violet">
		<EmptyState headingLevel={3} title={m.answer_sg_empty_title()} text={m.answer_sg_empty_text()}>
			{#snippet illustration()}<Illustration kind="empty" />{/snippet}
		</EmptyState>
		<ErrorState
			level={3}
			title={m.answer_sg_error_title()}
			text={m.answer_sg_error_text()}
			retryLabel={m.ui_error_failed_action()}
		>
			{#snippet illustration()}<Illustration kind="error" />{/snippet}
		</ErrorState>
	</div>

	<h3 class="mt-6 font-bold">{m.answer_sg_illustration_off()}</h3>
	<div class="mt-3 grid gap-4 sm:grid-cols-2" data-states="illustrations-off" data-course="teal">
		<EmptyState headingLevel={3} title={m.answer_sg_empty_title()} text={m.answer_sg_empty_text()}>
			{#snippet illustration()}<Illustration kind="empty" setting="off" />{/snippet}
			{#snippet action()}<Button variant="secondary" size="dense" icon="plus">
					{m.answer_step_add()}
				</Button>{/snippet}
		</EmptyState>
		<ErrorState
			level={3}
			title={m.answer_sg_error_title()}
			text={m.answer_sg_error_text()}
			retryLabel={m.ui_error_failed_action()}
		>
			{#snippet illustration()}<Illustration kind="error" setting="off" />{/snippet}
		</ErrorState>
	</div>
</section>
