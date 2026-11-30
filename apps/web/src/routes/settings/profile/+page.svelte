<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import { useHydrated } from '#lib/hydrated.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { ProfileProblem } from '#lib/server/settings/profile.ts';
	import { deviceTimeZone, timeZoneNames } from '#lib/time-zones.ts';
	import { DISPLAY_NAME_MAX_LENGTH, locales, type Locale } from '@teach/core';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const hydrated = useHydrated();

	const box = 'min-h-11 w-full rounded-control border-2 px-3';
	const field = `${box} border-line-strong bg-surface-raised text-ink`;
	// The address is shown as it is and is not edited here.
	const fixedField = `${box} border-line bg-surface-sunken text-ink-muted`;
	// Each language is named in itself, as in the language switch.
	const languageName: Record<Locale, string> = { de: 'Deutsch', en: 'English' };

	const problemText: Record<ProfileProblem, () => string> = {
		invalid_name: () => m.settings_problem_name({ max: DISPLAY_NAME_MAX_LENGTH }),
		invalid_locale: () => m.settings_problem_locale(),
		invalid_time_zone: () => m.settings_problem_time_zone(),
		failed: () => m.settings_problem_failed()
	};

	const problem = $derived(form?.problem ?? null);
	const saved = $derived(form?.saved === true || (form === null && data.saved));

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
	let banner = $state<HTMLDivElement>();

	// The message sits above the form, and the button that was pressed is below it.
	$effect(() => {
		if (form) banner?.scrollIntoView({ block: 'nearest' });
	});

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
	<title>{m.settings_profile_title()} · {m.settings_title()} · teach</title>
</svelte:head>

<section aria-labelledby="profile-heading">
	<Card>
		<h2 id="profile-heading" class="text-heading">{m.settings_profile_title()}</h2>
		<p class="mt-2 max-w-prose text-ink-muted">{m.settings_profile_intro()}</p>

		<div bind:this={banner} class="my-4 scroll-mt-4">
			<div role="status" aria-live="polite">
				{#if saved}
					<p
						class="rounded-control border-2 border-accent-deep bg-accent-tint px-4 py-3 font-medium text-accent-text"
					>
						{m.settings_saved()}
					</p>
				{/if}
			</div>
			{#if problem}
				<p
					role="alert"
					class="rounded-control border-2 border-danger-deep bg-danger-tint px-4 py-3 font-medium text-danger-text"
				>
					{problemText[problem]()}
				</p>
			{/if}
		</div>

		<form method="POST" use:enhance={submit} class="grid max-w-xl gap-5">
			<div class="grid gap-1.5">
				<label for="name" class="font-medium">{m.settings_name_label()}</label>
				<input
					id="name"
					name="name"
					type="text"
					autocomplete="name"
					maxlength={DISPLAY_NAME_MAX_LENGTH * 2}
					aria-invalid={problem === 'invalid_name'}
					aria-describedby="name-help"
					value={shown.name}
					class={field}
				/>
				<p id="name-help" class="text-caption text-ink-muted">
					{m.settings_name_help({ max: DISPLAY_NAME_MAX_LENGTH })}
				</p>
			</div>

			<div class="grid gap-1.5">
				<label for="email" class="font-medium">{m.settings_email_label()}</label>
				<input
					id="email"
					type="email"
					readonly
					aria-describedby="email-help"
					value={data.profile.email}
					class={fixedField}
				/>
				<p id="email-help" class="max-w-prose text-caption text-ink-muted">
					{m.settings_email_help()}
				</p>
			</div>

			<div class="grid gap-1.5">
				<label for="locale" class="font-medium">{m.settings_language_label()}</label>
				<select
					id="locale"
					name="locale"
					aria-invalid={problem === 'invalid_locale'}
					value={shown.locale}
					class={field}
				>
					{#each locales as code (code)}
						<option value={code} lang={code}>{languageName[code]}</option>
					{/each}
				</select>
			</div>

			<div class="grid gap-1.5">
				<label for="time-zone" class="font-medium">{m.settings_time_zone_label()}</label>
				<input
					id="time-zone"
					name="timeZone"
					type="text"
					list="time-zones"
					autocomplete="off"
					autocapitalize="none"
					spellcheck="false"
					aria-invalid={problem === 'invalid_time_zone'}
					aria-describedby="time-zone-help"
					value={zone}
					oninput={(event) => (chosenZone = event.currentTarget.value)}
					class={field}
				/>
				<!-- The list needs the browser, so that the server and the page never disagree on it. -->
				{#if hydrated.current}
					<datalist id="time-zones" aria-label={m.settings_time_zone_list()}>
						{#each timeZoneNames() as name (name)}
							<option value={name}></option>
						{/each}
					</datalist>
				{/if}
				<p id="time-zone-help" class="max-w-prose text-caption text-ink-muted">
					{m.settings_time_zone_help()}
				</p>
				<div>
					<Button variant="secondary" disabled={!hydrated.current} onclick={useDeviceZone}>
						{m.settings_time_zone_device()}
					</Button>
				</div>
				<div role="status" aria-live="polite">
					{#if deviceUnknown}
						<p class="text-caption text-ink-muted">{m.settings_time_zone_device_unknown()}</p>
					{/if}
				</div>
			</div>

			<div>
				<Button type="submit" disabled={saving}>
					{saving ? m.settings_saving() : m.settings_save()}
				</Button>
			</div>
		</form>
	</Card>
</section>
