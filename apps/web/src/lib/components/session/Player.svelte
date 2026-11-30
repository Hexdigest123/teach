<script lang="ts">
	import { enhance } from '$app/forms';
	import { goto, invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { navigating } from '$app/state';
	import { m } from '#lib/paraglide/messages.js';
	import type { StudyPage } from '#lib/study/types.ts';
	import Button from '../Button.svelte';
	import Dialog from '../Dialog.svelte';
	import EmptyState from '../EmptyState.svelte';
	import Illustration from '../mascot/Illustration.svelte';
	import Mascot from '../mascot/Mascot.svelte';
	import Skeleton from '../Skeleton.svelte';
	import SessionProgress from './SessionProgress.svelte';
	import TaskView from './TaskView.svelte';

	interface Props {
		data: StudyPage;
	}

	let { data }: Props = $props();

	let leaving = $state(false);
	let starting = $state(false);
	/** The task in front has an answer that the page data does not count yet. */
	let answeredHere = $state<string | null>(null);
	const done = $derived(
		data.state === 'session'
			? data.answered +
					(answeredHere !== null && answeredHere === data.current?.item.id && !data.current.attempt
						? 1
						: 0)
			: 0
	);
	const loadingNext = $derived(navigating.to !== null);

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
<div class="screen">
	{#if data.state === 'start'}
		<main id="main" tabindex="-1" class="content">
			{#if data.taskCount === 0}
				<EmptyState title={m.study_empty_title()} text={m.study_empty_text()}>
					{#snippet illustration()}
						<Illustration kind="empty" />
					{/snippet}
				</EmptyState>
			{:else}
				<EmptyState
					title={m.study_start_title()}
					text={m.study_start_count({ count: data.taskCount })}
				>
					{#snippet illustration()}
						<Mascot expression="happy" size="xl" />
					{/snippet}
					{#snippet action()}
						<form
							method="POST"
							action="?/start"
							use:enhance={() => {
								starting = true;
								return async ({ update }) => {
									await update();
									starting = false;
								};
							}}
						>
							<Button type="submit" loading={starting} icon="today">
								{m.study_start_action()}
							</Button>
						</form>
					{/snippet}
				</EmptyState>
			{/if}
		</main>
	{:else}
		<SessionProgress total={data.total} {done} onleave={() => (leaving = true)} />
		<main id="main" tabindex="-1" class="content">
			{#if data.current}
				{#if loadingNext}
					<div class="skeleton" aria-busy="true" aria-label={m.study_loading()}>
						<Skeleton variant="line" width="40%" />
						<Skeleton variant="block" height="6rem" />
						<Skeleton variant="block" height="4rem" />
					</div>
				{:else}
					{#key data.current.item.id}
						<TaskView
							task={data.current}
							courseId={data.course.id}
							sessionId={data.sessionId}
							lang={data.course.locale}
							last={data.current.position === data.total}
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
		min-height: 100dvh;
		background-color: var(--check-tint);
		color: var(--ink);
	}

	.content {
		max-width: 48rem;
		margin-inline: auto;
		padding: 2rem 1rem 12rem;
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
