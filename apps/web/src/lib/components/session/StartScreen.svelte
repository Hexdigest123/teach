<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { m } from '#lib/paraglide/messages.js';
	import type { StudyPage } from '#lib/study/types.ts';
	import Alert from '../Alert.svelte';
	import Button from '../Button.svelte';
	import Card from '../Card.svelte';
	import Chip from '../Chip.svelte';
	import EmptyState from '../EmptyState.svelte';
	import Field from '../Field.svelte';
	import Illustration from '../mascot/Illustration.svelte';
	import Link from '../Link.svelte';
	import Mascot from '../mascot/Mascot.svelte';
	import RadioGroup from '../RadioGroup.svelte';
	import Select from '../Select.svelte';

	interface Props {
		data: Extract<StudyPage, { state: 'start' }>;
	}

	let { data }: Props = $props();

	let starting = $state<string | null>(null);
	let skillId = $state('');
	let difficulty = $state('auto');

	const skillError = $derived(
		(page.form as { startError?: string } | null)?.startError === 'skill' && skillId === ''
			? m.practice_start_skill_error()
			: null
	);
	/** Why a node or a test-out of the lesson path could not be started. */
	const pathRefusal = $derived.by(() => {
		switch ((page.form as { startError?: string } | null)?.startError) {
			case 'locked':
				return m.lesson_start_locked();
			case 'preparing':
				return m.lesson_start_preparing();
			case 'empty':
				return m.lesson_start_empty();
			case 'node':
			case 'unit':
			case 'test-out':
				return m.lesson_start_gone();
			default:
				return null;
		}
	});
	const skillOptions = $derived([
		{ value: '', label: m.practice_start_skill_placeholder() },
		...data.skills.map((skill) => ({
			value: skill.id,
			label: skill.practicable ? skill.name : m.practice_skill_no_tasks({ name: skill.name }),
			disabled: !skill.practicable
		}))
	]);

	const difficultyOptions = $derived([
		{ value: 'auto', label: m.practice_difficulty_auto() },
		{ value: 'easier', label: m.practice_difficulty_easier() },
		{ value: 'harder', label: m.practice_difficulty_harder() }
	]);

	/** Keeps the button of a started session busy until the page has moved on. */
	const submit = (kind: string) => () => {
		starting = kind;
		return async ({ update }: { update: () => Promise<void> }) => {
			await update();
			starting = null;
		};
	};
</script>

<!--
	@component
	What can be started in a course: today's session, practice of one skill, exam mode, or a
	check over every task. Each is its own form, so that each works without script.
-->
{#snippet proofs()}
	{#if data.proofs > 0}
		<Card as="section" aria-labelledby="start-proofs">
			<h2 id="start-proofs" class="heading">{m.study_start_proofs()}</h2>
			<p class="count">{m.study_start_proofs_count({ count: data.proofs })}</p>
			<Button
				variant="secondary"
				icon="file"
				href={resolve('/courses/[id]/study/proof', { id: data.course.id })}
			>
				{m.study_start_proofs_action()}
			</Button>
		</Card>
	{/if}
{/snippet}

<main id="main" tabindex="-1" class="content">
	<div class="exit">
		<Link href={resolve('/courses/[id]', { id: data.course.id })} variant="standalone">
			{m.coursenav_study_exit()}
		</Link>
	</div>
	{#if pathRefusal}
		<Alert tone="warning">{pathRefusal}</Alert>
	{/if}
	{#if data.taskCount === 0}
		<EmptyState title={m.study_empty_title()} text={m.study_empty_text()}>
			{#snippet illustration()}
				<Illustration kind="empty" />
			{/snippet}
		</EmptyState>
		<div class="options">{@render proofs()}</div>
	{:else}
		<header class="top">
			<Mascot expression="happy" size="lg" />
			<h1 class="title">{data.course.title}</h1>
		</header>

		<div class="options">
			{#if data.intent}
				{@const intent = data.intent}
				<Card as="section" aria-labelledby="start-intent">
					<h2 id="start-intent" class="heading">
						{intent.mode === 'practice'
							? m.practice_intent_practice({ skill: intent.skill.name })
							: m.practice_intent_introduce({ skill: intent.skill.name })}
					</h2>
					<form class="form" method="POST" action="?/start" use:enhance={submit('intent')}>
						<input type="hidden" name="kind" value={intent.mode} />
						<input type="hidden" name="skillId" value={intent.skill.id} />
						{#if intent.mode === 'practice'}
							<RadioGroup
								legend={m.practice_start_difficulty()}
								name="difficulty"
								layout="segments"
								bind:value={difficulty}
								options={difficultyOptions}
							/>
						{/if}
						<Button
							type="submit"
							icon={intent.mode === 'practice' ? 'practice' : 'course'}
							loading={starting === 'intent'}
							disabled={intent.mode === 'practice' && !intent.skill.practicable}
						>
							{intent.mode === 'practice'
								? m.practice_start_practice_action()
								: m.practice_intent_introduce_action()}
						</Button>
					</form>
				</Card>
			{/if}

			{#snippet exam()}
				<Card as="section" aria-labelledby="start-exam">
					<h2 id="start-exam" class="heading">
						{m.practice_start_exam()}
						{#if data.exam.near}<Chip tone="check" icon="calendar">
								{m.practice_start_exam_near()}
							</Chip>{/if}
					</h2>
					<form method="POST" action="?/start" use:enhance={submit('exam')}>
						<input type="hidden" name="kind" value="exam" />
						<Button
							type="submit"
							variant={data.exam.near ? 'primary' : 'secondary'}
							icon="shield"
							loading={starting === 'exam'}
							disabled={!data.exam.available}
						>
							{m.practice_start_exam_action()}
						</Button>
					</form>
				</Card>
			{/snippet}

			{#if data.exam.near}{@render exam()}{/if}

			<Card as="section" aria-labelledby="start-today">
				<h2 id="start-today" class="heading">{m.practice_start_today()}</h2>
				<form method="POST" action="?/start" use:enhance={submit('today')}>
					<input type="hidden" name="kind" value="today" />
					<Button type="submit" icon="today" loading={starting === 'today'}>
						{m.practice_start_today_action()}
					</Button>
				</form>
			</Card>

			<Card as="section" aria-labelledby="start-practice">
				<h2 id="start-practice" class="heading">{m.practice_start_practice()}</h2>
				<form class="form" method="POST" action="?/start" use:enhance={submit('practice')}>
					<input type="hidden" name="kind" value="practice" />
					<Field label={m.practice_start_skill()} error={skillError}>
						<Select name="skillId" bind:value={skillId} options={skillOptions} />
					</Field>
					<RadioGroup
						legend={m.practice_start_difficulty()}
						name="difficulty"
						layout="segments"
						bind:value={difficulty}
						options={difficultyOptions}
					/>
					<Button
						type="submit"
						variant="secondary"
						icon="practice"
						loading={starting === 'practice'}
					>
						{m.practice_start_practice_action()}
					</Button>
				</form>
			</Card>

			{#if !data.exam.near}{@render exam()}{/if}

			<Card as="section" aria-labelledby="start-check">
				<h2 id="start-check" class="heading">{m.practice_start_check()}</h2>
				<p class="count">{m.study_start_count({ count: data.taskCount })}</p>
				<form method="POST" action="?/start" use:enhance={submit('check')}>
					<input type="hidden" name="kind" value="check" />
					<Button type="submit" variant="secondary" icon="shield" loading={starting === 'check'}>
						{m.study_start_action()}
					</Button>
				</form>
			</Card>

			{@render proofs()}
		</div>
	{/if}
</main>

<style>
	.content {
		max-width: 48rem;
		margin-inline: auto;
		padding: 2rem 1rem 4rem;
	}

	.content:focus {
		outline: none;
	}

	.exit {
		margin-bottom: 1rem;
	}

	.top {
		display: flex;
		align-items: center;
		gap: 1rem;
		margin-bottom: 1.5rem;
	}

	.title {
		margin: 0;
		font-size: 1.5rem;
		font-weight: 800;
	}

	.options {
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}

	.heading {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
		margin: 0 0 0.75rem;
		font-size: 1.125rem;
		font-weight: 700;
	}

	.form {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 1rem;
	}

	.count {
		margin: 0 0 0.75rem;
		color: var(--ink-muted);
	}
</style>
