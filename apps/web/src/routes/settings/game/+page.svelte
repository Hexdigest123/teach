<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { pageTitle } from '#lib/brand.ts';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import Notices from '#lib/components/Notices.svelte';
	import RadioGroup from '#lib/components/RadioGroup.svelte';
	import Switch from '#lib/components/Switch.svelte';
	import type { Notice } from '#lib/components/types.ts';
	import { useHydrated } from '#lib/hydrated.svelte.ts';
	import { playSound, soundNames, type SoundName } from '#lib/game-sound.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const hydrated = useHydrated();

	const options = $derived([
		{ value: 'full', label: m.game_mode_full() },
		{ value: 'calm', label: m.game_mode_calm() },
		{ value: 'off', label: m.game_mode_off() }
	]);
	const soundLabel: Record<SoundName, () => string> = {
		correct: () => m.game_sound_correct(),
		finished: () => m.game_sound_finished(),
		badge: () => m.game_sound_badge()
	};

	let mode = $state<string>();
	let sound = $state<boolean>();
	const shownMode = $derived(mode ?? data.setting.mode);
	const shownSound = $derived(sound ?? data.setting.sound);

	const notice = $derived<Notice | null>(
		form?.problem === 'invalid_mode'
			? { tone: 'error', text: m.game_problem_invalid_mode() }
			: form?.problem === 'failed'
				? { tone: 'error', text: m.game_problem_failed() }
				: form?.saved
					? { tone: 'success', text: m.settings_saved() }
					: null
	);

	let saving = $state(false);
	const submit: SubmitFunction = () => {
		saving = true;
		return async ({ update }) => {
			saving = false;
			mode = undefined;
			sound = undefined;
			await update({ reset: false });
		};
	};
</script>

<svelte:head>
	<title>{pageTitle(`${m.game_settings_title()} · ${m.settings_title()}`)}</title>
</svelte:head>

<section aria-labelledby="game-heading">
	<Card>
		<h2 id="game-heading" class="text-heading">{m.game_settings_title()}</h2>
		<Notices {notice} reveal class="mt-4" />
		<form method="POST" use:enhance={submit} class="form-grid mt-6">
			<RadioGroup
				legend={m.game_settings_mode()}
				legendHidden
				name="mode"
				layout="segments"
				{options}
				value={shownMode}
				disabled={!hydrated.current}
				onchange={(value: string) => {
					mode = value;
				}}
			/>
			<div class="flex flex-wrap items-center gap-x-8 gap-y-3">
				<Switch
					name="sound"
					label={m.game_settings_sound()}
					checked={shownSound}
					disabled={!hydrated.current}
					onchange={(event: Event & { currentTarget: HTMLInputElement }) => {
						sound = event.currentTarget.checked;
					}}
				/>
				<div class="flex flex-wrap gap-2" role="group" aria-label={m.game_settings_sound_preview()}>
					{#each soundNames as name (name)}
						<Button
							variant="secondary"
							icon="game"
							disabled={!hydrated.current || shownMode === 'off'}
							onclick={() => playSound(name)}
						>
							{soundLabel[name]()}
						</Button>
					{/each}
				</div>
			</div>
			<div class="form-actions">
				<Button type="submit" loading={saving} disabled={!hydrated.current}>
					{m.game_settings_save()}
				</Button>
			</div>
		</form>
	</Card>
</section>
