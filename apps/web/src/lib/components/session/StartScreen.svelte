<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { m } from '#lib/paraglide/messages.js';
	import type { StudyPage } from '#lib/study/types.ts';
	import Alert from '../Alert.svelte';
	import Button from '../Button.svelte';

	interface Props {
		data: Extract<StudyPage, { state: 'start' }>;
	}

	let { data }: Props = $props();

	/** Why the start that was asked for was refused. */
	const refusal = $derived.by(() => {
		switch ((page.form as { startError?: string } | null)?.startError) {
			case 'locked':
				return m.lesson_start_locked();
			case 'preparing':
				return m.lesson_start_preparing();
			case 'empty':
				return m.lesson_start_empty();
			case 'introduce':
				return m.fix_study_start_introduce();
			case 'practice':
				return m.fix_study_start_practice();
			case 'check':
				return m.fix_study_start_check();
			default:
				return m.lesson_start_gone();
		}
	});
</script>

<!--
	@component
	What the study route shows without a session: only why a start was refused (a lesson that is
	locked or still being prepared, an introduction outside the path, practice of a skill before its
	check is passed), and the way back to the path. Sessions start from the path and the practice
	hub; the route sends every other visit to the course home.
-->
<main id="main" tabindex="-1" class="content">
	<Alert tone="warning">{refusal}</Alert>
	<div class="back">
		<Button href={resolve('/courses/[id]', { id: data.course.id })} icon="view-path">
			{m.home_practice_to_path()}
		</Button>
	</div>
</main>

<style>
	.content {
		display: grid;
		gap: 1.5rem;
		padding: 2rem clamp(1rem, 4vw, 3rem) 4rem;
	}

	.content:focus {
		outline: none;
	}

	.back {
		display: flex;
		flex-wrap: wrap;
	}
</style>
