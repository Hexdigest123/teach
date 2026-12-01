<script lang="ts">
	import { enhance } from '$app/forms';
	import { pageTitle } from '#lib/brand.ts';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import Field from '#lib/components/Field.svelte';
	import Input from '#lib/components/Input.svelte';
	import Notices from '#lib/components/Notices.svelte';
	import Switch from '#lib/components/Switch.svelte';
	import type { Notice } from '#lib/components/types.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const problem = $derived(form && 'problem' in form ? form.problem : null);
	const notice = $derived<Notice | null>(
		problem
			? { tone: 'error', text: m.notifications_problem_time() }
			: form && 'saved' in form
				? { tone: 'success', text: m.notifications_saved() }
				: null
	);
</script>

<svelte:head>
	<title>{pageTitle(`${m.settings_nav_notifications()} · ${m.settings_title()}`)}</title>
</svelte:head>

<section aria-labelledby="notifications-heading">
	<Card>
		<h2 id="notifications-heading" class="text-heading">{m.notifications_title()}</h2>
		<Notices {notice} reveal class="mt-4" />
		<form
			method="POST"
			use:enhance={() =>
				async ({ update }) =>
					update({ reset: false })}
			class="form-grid mt-6"
		>
			<Switch
				name="dailyReminder"
				label={m.notifications_daily()}
				hint={m.notifications_daily_hint()}
				checked={data.notifications.dailyReminder}
			/>
			<Field
				label={m.notifications_time()}
				hint={m.notifications_zone({ zone: data.notifications.timeZone })}
			>
				<Input
					name="time"
					type="time"
					required
					invalid={problem === 'invalid_time'}
					value={data.notifications.time}
				/>
			</Field>
			<div class="form-actions">
				<Button type="submit" icon="check">{m.notifications_save()}</Button>
			</div>
		</form>
	</Card>
</section>
