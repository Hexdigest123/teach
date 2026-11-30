<script lang="ts">
	import { enhance } from '$app/forms';
	import { m } from '#lib/paraglide/messages.js';
	import type { StudyPage } from '#lib/study/types.ts';
	import Button from '../Button.svelte';
	import Chip from '../Chip.svelte';
	import Mascot from '../mascot/Mascot.svelte';

	interface Props {
		data: Extract<StudyPage, { state: 'mode' }>;
	}

	let { data }: Props = $props();

	let busy = $state(false);

	const level = $derived(
		data.expertise === 'novice'
			? m.practice_introduce_novice()
			: data.expertise === 'intermediate'
				? m.practice_introduce_intermediate()
				: data.expertise === 'advanced'
					? m.practice_introduce_advanced()
					: null
	);
</script>

<!--
	@component
	The place of an introduction in the day, until the screens of the introduction flows are
	plugged into `mode-views.ts`: it names the skill and the level of the introduction and moves
	on. Nothing is asked of the learner here and nothing is recorded.
-->
<main id="main" tabindex="-1" class="content">
	<Mascot expression="happy" size="lg" />
	<h1 class="title">
		{data.skill
			? m.practice_introduce_title({ skill: data.skill.name })
			: m.practice_mode_unavailable()}
	</h1>
	{#if level}<Chip tone="practice" icon="course">{m.practice_introduce_level({ level })}</Chip>{/if}
	<form
		method="POST"
		action="?/continue"
		use:enhance={() => {
			busy = true;
			return async ({ update }) => {
				await update();
				busy = false;
			};
		}}
	>
		<input type="hidden" name="sessionId" value={data.sessionId} />
		<Button type="submit" loading={busy}>{m.practice_introduce_continue()}</Button>
	</form>
</main>

<style>
	.content {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 1rem;
		max-width: 48rem;
		margin-inline: auto;
		padding: 2rem 1rem 4rem;
	}

	.content:focus {
		outline: none;
	}

	.title {
		margin: 0;
		font-size: 1.5rem;
		font-weight: 800;
	}
</style>
