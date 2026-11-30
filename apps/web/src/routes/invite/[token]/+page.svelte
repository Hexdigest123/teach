<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { DISPLAY_NAME_MAX_LENGTH, INVITATION_VALID_DAYS } from '@teach/core';
	import { onMount } from 'svelte';
	import { pageTitle } from '#lib/brand.ts';
	import Alert from '#lib/components/Alert.svelte';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import Field from '#lib/components/Field.svelte';
	import Input from '#lib/components/Input.svelte';
	import Link from '#lib/components/Link.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { formatMoment } from '#lib/format.ts';
	import { useHydrated } from '#lib/hydrated.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const hydrated = useHydrated();
	const locale = getLocale();

	// The links of the person's own address bar: the invitation, and the way to sign in.
	const signInHref = resolve('/sign-in');

	/**
	 * form: the invitation is good and asks for a name. The others say that the
	 * link cannot be used, and why; they come from the page load, or from the
	 * form when the link stopped working while the person was typing.
	 */
	const view = $derived(
		form?.problem === 'expired' || form?.problem === 'invalid' || form?.problem === 'account_exists'
			? form.problem
			: data.state === 'valid'
				? 'form'
				: data.state
	);
	const title = $derived(
		{
			form: m.invite_title(),
			expired: m.invite_expired_title(),
			invalid: m.invite_invalid_title(),
			account_exists: m.invite_exists_title(),
			'rate-limited': m.invite_limited_title(),
			'signed-in': m.invite_signed_in_title(),
			failed: m.invite_failed_title()
		}[view]
	);
	const who = $derived(
		data.user === null ? '' : data.user.name === '' ? data.user.email : data.user.name
	);

	const nameProblem = $derived(form?.problem === 'invalid_name' ? form.nameProblem : null);
	const nameProblemText = $derived(
		nameProblem === 'missing'
			? m.invite_name_missing()
			: nameProblem === 'too_long'
				? m.invite_name_too_long({ max: DISPLAY_NAME_MAX_LENGTH })
				: nameProblem === 'invalid_characters'
					? m.invite_name_invalid()
					: ''
	);
	const typedName = $derived(
		form?.problem === 'invalid_name' || form?.problem === 'failed' ? form.name : ''
	);

	// The time zone is the browser's. The page is first written for UTC, and says so.
	let timeZone = $state('UTC');
	onMount(() => {
		try {
			timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
		} catch {
			// The browser does not say: the account starts in UTC.
		}
	});
	const expires = $derived(
		data.state === 'valid'
			? `${formatMoment(data.expiresAt, locale, timeZone)}${timeZone === 'UTC' ? ' UTC' : ''}`
			: ''
	);

	let submitting = $state(false);
	let nameInput = $state<HTMLInputElement | null>(null);

	const submit: SubmitFunction = () => {
		submitting = true;
		return async ({ update }) => {
			await update();
			submitting = false;
		};
	};

	// A name that cannot be used is the one thing to fix: the cursor goes to it.
	$effect(() => {
		if (nameProblem !== null) nameInput?.focus();
	});
</script>

<svelte:head>
	<title>{pageTitle(title)}</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class="mx-auto max-w-md">
	{#if view === 'form' && data.state === 'valid'}
		<PageHeader
			title={m.invite_title()}
			text={data.inviter === null
				? m.invite_intro_anonymous()
				: m.invite_intro({ inviter: data.inviter })}
		/>
		<div class="mt-6">
			<Card>
				<form method="POST" novalidate use:enhance={submit} aria-busy={submitting}>
					<Field label={m.invite_email_label()} hint={m.invite_email_hint()}>
						<Input type="email" readonly value={data.email} />
					</Field>
					<Field
						label={m.invite_name_label()}
						hint={m.invite_name_hint()}
						error={nameProblem === null ? null : nameProblemText}
						class="mt-4"
					>
						<Input
							name="name"
							type="text"
							autocomplete="name"
							maxlength={DISPLAY_NAME_MAX_LENGTH}
							required
							value={typedName}
							bind:ref={nameInput}
							readonly={submitting}
						/>
					</Field>
					<Input type="hidden" name="timeZone" value={timeZone} />
					{#if form?.problem === 'failed'}
						<Alert tone="error" class="mt-4">{m.invite_failed_form()}</Alert>
					{/if}
					<div class="mt-4">
						<Button type="submit" fullWidth disabled={submitting}>
							{submitting ? m.invite_submitting() : m.invite_submit()}
						</Button>
					</div>
					<p class="mt-4 text-caption text-ink-muted">
						{m.invite_expires({ moment: expires })}
						{m.invite_next()}
					</p>
				</form>
			</Card>
		</div>
	{:else if view === 'expired'}
		<PageHeader
			title={m.invite_expired_title()}
			text={m.invite_expired_text({ days: INVITATION_VALID_DAYS })}
		/>
		<p class="mt-6 text-ink-muted">{m.invite_have_account()}</p>
		<Link href={signInHref} size="regular">{m.invite_to_sign_in()}</Link>
	{:else if view === 'invalid'}
		<PageHeader title={m.invite_invalid_title()} text={m.invite_invalid_text()} />
		<p class="mt-6 text-ink-muted">{m.invite_have_account()}</p>
		<Link href={signInHref} size="regular">{m.invite_to_sign_in()}</Link>
	{:else if view === 'account_exists'}
		<PageHeader title={m.invite_exists_title()} text={m.invite_exists_text()} />
		<Link href={signInHref} size="regular" class="mt-4">{m.invite_to_sign_in()}</Link>
	{:else if view === 'rate-limited'}
		<PageHeader title={m.invite_limited_title()} text={m.invite_limited_text()} />
	{:else if view === 'signed-in'}
		<PageHeader title={m.invite_signed_in_title()} text={m.invite_signed_in_text({ who })} />
		<div class="mt-6">
			<Card>
				<div class="grid gap-4">
					<form method="GET" action={resolve('/')} class="grid">
						<Button type="submit">{m.invite_signed_in_continue()}</Button>
					</form>
					<form method="POST" action={resolve('/sign-out')} class="grid">
						<Input type="hidden" name="redirectTo" value={page.url.pathname} />
						<Button type="submit" variant="secondary">{m.invite_signed_in_sign_out()}</Button>
					</form>
				</div>
			</Card>
		</div>
	{:else}
		<PageHeader title={m.invite_failed_title()} text={m.invite_failed_text()} />
		<div class="mt-6">
			<Button variant="secondary" disabled={!hydrated.current} onclick={() => location.reload()}>
				{m.invite_retry()}
			</Button>
		</div>
	{/if}
</div>
