<script lang="ts">
	import { goto, invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { navigating } from '$app/state';
	import { m } from '#lib/paraglide/messages.js';
	import type { StudyPage } from '#lib/study/types.ts';
	import Button from '../Button.svelte';
	import Dialog from '../Dialog.svelte';
	import EmptyState from '../EmptyState.svelte';
	import LessonStrip from './LessonStrip.svelte';
	import Illustration from '../mascot/Illustration.svelte';
	import Mascot from '../mascot/Mascot.svelte';
	import Skeleton from '../Skeleton.svelte';
	import { modeViews } from './mode-views.ts';
	import SessionProgress from './SessionProgress.svelte';
	import StartScreen from './StartScreen.svelte';
	import TaskView from './TaskView.svelte';

	interface Props {
		data: StudyPage;
	}

	let { data }: Props = $props();

	let leaving = $state(false);
	/** The task in front has an answer that the page data does not count yet. */
	let answeredHere = $state<string | null>(null);
	/** The XP of the verdict the person has just seen, which the page data does not count yet. */
	let gained = $state(0);
	const done = $derived(
		data.state === 'session'
			? data.answered +
					(answeredHere !== null && answeredHere === data.current?.item.id && !data.current.attempt
						? 1
						: 0)
			: 0
	);
	const loadingNext = $derived(navigating.to !== null);
	const xp = $derived(
		data.state === 'session' && data.game.mode !== 'off'
			? data.game.xp +
					(answeredHere !== null && answeredHere === data.current?.item.id && !data.current.attempt
						? gained
						: 0)
			: null
	);

	async function next() {
		await invalidateAll();
		document.getElementById('main')?.focus();
	}

	function leave() {
		void goto(resolve('/'));
	}
</script>

<!--
	@component
	The session player in check mode. The whole screen takes a soft tint of the check colour and
	the header band is that colour; nothing but the task is on it. The mascot is on the start and
	the end of a session and never while a task is open.
-->
<div class="screen" data-mode={data.state === 'session' ? data.mode : 'check'}>
	{#if data.state === 'start'}
		<StartScreen {data} />
	{:else if data.state === 'mode'}
		{@const View = modeViews[data.mode]}
		{#if View}
			<View {data} />
		{:else}
			<main id="main" tabindex="-1" class="content">
				<EmptyState title={m.practice_mode_unavailable()}>
					{#snippet illustration()}
						<Illustration kind="empty" />
					{/snippet}
					{#snippet action()}
						<Button href={resolve('/')}>{m.study_finished_done()}</Button>
					{/snippet}
				</EmptyState>
			</main>
		{/if}
	{:else}
		<SessionProgress
			total={data.total}
			{done}
			mode={data.mode}
			{xp}
			onleave={() => (leaving = true)}
		/>
		<main id="main" tabindex="-1" class="content">
			{#if data.current}
				{#if loadingNext}
					<div class="skeleton" aria-busy="true" aria-label={m.study_loading()}>
						<Skeleton variant="line" width="40%" />
						<Skeleton variant="block" height="6rem" />
						<Skeleton variant="block" height="4rem" />
					</div>
				{:else}
					<LessonStrip
						round={data.lesson?.round ?? null}
						count={data.total}
						testOut={data.testOut ?? null}
					/>
					{#key data.current.item.id}
						<TaskView
							task={data.current}
							courseId={data.course.id}
							sessionId={data.sessionId}
							mode={data.mode}
							lang={data.course.locale}
							last={data.current.position === data.total}
							gameMode={data.game.mode}
							onxp={(amount: number) => (gained = amount)}
							onanswered={() => (answeredHere = data.current?.item.id ?? null)}
							onnext={next}
						/>
					{/key}
				{/if}
			{:else}
				<EmptyState
					title={m.study_finished_title()}
					text={m.study_finished_line({ total: data.total })}
				>
					{#snippet illustration()}
						<Mascot expression="happy" size="xl" />
					{/snippet}
					{#snippet action()}
						<Button href={resolve('/')}>{m.study_finished_done()}</Button>
					{/snippet}
				</EmptyState>
			{/if}
		</main>

		<Dialog
			bind:open={leaving}
			title={m.study_leave_title()}
			description={m.study_leave_text()}
			confirmLabel={m.study_leave_confirm()}
			cancelLabel={m.study_leave_stay()}
			size="regular"
			onconfirm={leave}
		>
			<span></span>
		</Dialog>
	{/if}
</div>

<style>
	.screen {
		--mode-tint: var(--check-tint);
		--mode-deep: var(--check-deep);
		min-height: 100dvh;
		background-color: var(--mode-tint);
		color: var(--ink);
	}

	.screen[data-mode='practice'] {
		--mode-tint: var(--practice-tint);
		--mode-deep: var(--practice-deep);
	}

	.content {
		max-width: 48rem;
		margin-inline: auto;
		padding: 2rem 1rem 12rem;
	}

	/* Practice puts the tutor beside the task, so it takes the width of the screen. */
	.screen[data-mode='practice'] .content {
		max-width: none;
	}

	/* The bottom room is for the verdict sheet of a phone; beside the task the tutor needs it to stay in view. */
	@media (min-width: 60rem) {
		.screen[data-mode='practice'] .content {
			padding-bottom: 2rem;
		}
	}

	.content:focus {
		outline: none;
	}

	.skeleton {
		display: flex;
		flex-direction: column;
		gap: 1.5rem;
	}
</style>
