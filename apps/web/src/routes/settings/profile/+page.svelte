<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { pageTitle } from '#lib/brand.ts';
	import Avatar from '#lib/components/Avatar.svelte';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import Field from '#lib/components/Field.svelte';
	import Input from '#lib/components/Input.svelte';
	import Notices from '#lib/components/Notices.svelte';
	import Select from '#lib/components/Select.svelte';
	import type { Notice } from '#lib/components/types.ts';
	import { useHydrated } from '#lib/hydrated.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { ProfileProblem } from '#lib/server/settings/profile.ts';
	import { deviceTimeZone, timeZoneNames } from '#lib/time-zones.ts';
	import { DISPLAY_NAME_MAX_LENGTH, locales, type Locale } from '@teach/core';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const hydrated = useHydrated();

	// Each language is named in itself, as in the language switch.
	const languageName: Record<Locale, string> = { de: 'Deutsch', en: 'English' };
	const languageOptions = locales.map((code) => ({
		value: code,
		label: languageName[code],
		lang: code
	}));

	const problemText: Record<ProfileProblem, () => string> = {
		invalid_name: () => m.settings_problem_name({ max: DISPLAY_NAME_MAX_LENGTH }),
		invalid_locale: () => m.settings_problem_locale(),
		invalid_time_zone: () => m.settings_problem_time_zone(),
		failed: () => m.settings_problem_failed()
	};

	const problem = $derived(form?.problem ?? null);
	const saved = $derived(form?.saved === true || (form === null && data.saved));
	// The message sits above the form, and the button that was pressed is below it.
	const notice = $derived<Notice | null>(
		problem
			? { tone: 'error', text: problemText[problem]() }
			: saved
				? { tone: 'success', text: m.settings_saved() }
				: null
	);

	// What was typed comes back with a refusal; otherwise the account's values stand.
	const shown = $derived({
		name: form?.values?.name ?? data.profile.name,
		locale: form?.values?.locale ?? data.profile.locale,
		timeZone: form?.values?.timeZone ?? data.profile.timeZone
	});
	let chosenZone = $state<string>();
	const zone = $derived(chosenZone ?? shown.timeZone);

	let saving = $state(false);
	let deviceUnknown = $state(false);

	function typeZone(event: Event & { currentTarget: HTMLInputElement }) {
		chosenZone = event.currentTarget.value;
	}

	function useDeviceZone() {
		const device = deviceTimeZone();
		deviceUnknown = device === undefined;
		if (device !== undefined) chosenZone = device;
	}

	const submit: SubmitFunction = () => {
		saving = true;
		return async ({ result, update }) => {
			saving = false;
			// The words of the page do not change by themselves: a new language is a new page.
			if (result.type === 'redirect') {
				window.location.assign(result.location);
				return;
			}
			// What was saved is shown in place of what was typed: a time zone is written as it is stored.
			if (result.type === 'success') chosenZone = undefined;
			await update({ reset: false });
		};
	};
</script>

<svelte:head>
	<title>{pageTitle(`${m.settings_profile_title()} · ${m.settings_title()}`)}</title>
</svelte:head>

<section aria-labelledby="profile-heading">
	<Card>
		<h2 id="profile-heading" class="text-heading">{m.settings_profile_title()}</h2>
		<div class="mt-4 flex items-center gap-4">
			<Avatar name={data.profile.name} email={data.profile.email} size="xl" />
			<div class="min-w-0">
				<p class="font-bold [overflow-wrap:anywhere]">
					{data.profile.name === '' ? data.profile.email : data.profile.name}
				</p>
				{#if data.profile.name !== ''}
					<p class="text-caption [overflow-wrap:anywhere] text-ink-muted">{data.profile.email}</p>
				{/if}
			</div>
		</div>

		<Notices {notice} reveal class="mt-4" />

		<form method="POST" use:enhance={submit} class="form-grid mt-6">
			<Field
				label={m.settings_name_label()}
				hint={m.settings_name_help({ max: DISPLAY_NAME_MAX_LENGTH })}
			>
				<Input
					name="name"
					type="text"
					autocomplete="name"
					maxlength={DISPLAY_NAME_MAX_LENGTH * 2}
					invalid={problem === 'invalid_name'}
					value={shown.name}
				/>
			</Field>

			<Field label={m.settings_email_label()} hint={m.settings_email_help()}>
				<Input type="email" readonly value={data.profile.email} />
			</Field>

			<Field label={m.settings_language_label()}>
				<Select
					name="locale"
					options={languageOptions}
					invalid={problem === 'invalid_locale'}
					value={shown.locale}
				/>
			</Field>

			<Field
				label={m.settings_time_zone_label()}
				hint={m.settings_time_zone_help()}
				class="form-wide"
			>
				<!-- The zone and the way to take it from the device, side by side while they fit. -->
				<div class="grid gap-1.5">
					<div class="flex flex-wrap gap-2">
						<div class="min-w-48 flex-1">
							<Input
								name="timeZone"
								type="text"
								autocomplete="off"
								autocapitalize="none"
								spellcheck={false}
								invalid={problem === 'invalid_time_zone'}
								value={zone}
								oninput={typeZone}
								suggestions={hydrated.current ? timeZoneNames() : undefined}
								suggestionsLabel={m.settings_time_zone_list()}
							/>
						</div>
						<Button
							variant="secondary"
							icon="device"
							disabled={!hydrated.current}
							onclick={useDeviceZone}
						>
							{m.settings_time_zone_device()}
						</Button>
					</div>
					<div role="status" aria-live="polite">
						{#if deviceUnknown}
							<p class="text-caption text-ink-muted">{m.settings_time_zone_device_unknown()}</p>
						{/if}
					</div>
				</div>
			</Field>

			<div class="form-actions">
				<Button type="submit" icon="check" loading={saving}>
					{saving ? m.settings_saving() : m.settings_save()}
				</Button>
			</div>
		</form>
	</Card>
</section>
