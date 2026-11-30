<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { DISPLAY_NAME_MAX_LENGTH, INVITATION_VALID_DAYS } from '@teach/core';
	import { onMount } from 'svelte';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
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
	let nameInput = $state<HTMLInputElement>();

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

	const fieldClass =
		'min-h-12 w-full rounded-control border-2 border-line-strong bg-surface-raised px-3 text-ink read-only:text-ink-muted';
	const noticeClass =
		'mt-4 flex items-start gap-3 rounded-control border-2 border-line-strong bg-surface-sunken px-3 py-2 text-ink';
	const markerClass =
		'mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full border-2 border-ink text-sm leading-none font-black';
	const linkClass =
		'inline-flex min-h-11 items-center font-bold text-accent-text underline underline-offset-2';
</script>

<svelte:head>
	<title>{title} · teach</title>
	<meta name="robots" content="noindex" />
</svelte:head>

{#snippet heading(title: string, text: string)}
	<h1 class="text-display">{title}</h1>
	<p class="mt-3 max-w-prose text-ink-muted">{text}</p>
{/snippet}

{#snippet notice(text: string)}
	<p class={noticeClass}>
		<span class={markerClass} aria-hidden="true">!</span>
		<span>{text}</span>
	</p>
{/snippet}

<div class="mx-auto max-w-md">
	{#if view === 'form' && data.state === 'valid'}
		<h1 class="text-display">{m.invite_title()}</h1>
		<p class="mt-3 text-ink-muted">
			{data.inviter === null
				? m.invite_intro_anonymous()
				: m.invite_intro({ inviter: data.inviter })}
		</p>
		<div class="mt-6">
			<Card>
				<form method="POST" novalidate use:enhance={submit} aria-busy={submitting}>
					<div class="grid gap-1.5">
						<label for="email" class="font-medium">{m.invite_email_label()}</label>
						<input
							id="email"
							type="email"
							readonly
							value={data.email}
							aria-describedby="email-hint"
							class={fieldClass}
						/>
						<p id="email-hint" class="text-caption text-ink-muted">{m.invite_email_hint()}</p>
					</div>
					<div class="mt-4 grid gap-1.5">
						<label for="name" class="font-medium">{m.invite_name_label()}</label>
						<input
							id="name"
							name="name"
							type="text"
							autocomplete="name"
							maxlength={DISPLAY_NAME_MAX_LENGTH}
							required
							value={typedName}
							aria-invalid={nameProblem === null ? undefined : 'true'}
							aria-describedby={nameProblem === null ? 'name-hint' : 'name-error name-hint'}
							class={fieldClass}
							bind:this={nameInput}
							readonly={submitting}
						/>
						<p id="name-hint" class="text-caption text-ink-muted">{m.invite_name_hint()}</p>
					</div>
					<input type="hidden" name="timeZone" value={timeZone} />
					<div role="alert">
						{#if nameProblem !== null}
							<div id="name-error">{@render notice(nameProblemText)}</div>
						{:else if form?.problem === 'failed'}
							{@render notice(m.invite_failed_form())}
						{/if}
					</div>
					<div class="mt-4 grid">
						<Button type="submit" disabled={submitting}>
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
		{@render heading(
			m.invite_expired_title(),
			m.invite_expired_text({ days: INVITATION_VALID_DAYS })
		)}
		<p class="mt-6 text-ink-muted">{m.invite_have_account()}</p>
		<a href={signInHref} class={linkClass}>{m.invite_to_sign_in()}</a>
	{:else if view === 'invalid'}
		{@render heading(m.invite_invalid_title(), m.invite_invalid_text())}
		<p class="mt-6 text-ink-muted">{m.invite_have_account()}</p>
		<a href={signInHref} class={linkClass}>{m.invite_to_sign_in()}</a>
	{:else if view === 'account_exists'}
		{@render heading(m.invite_exists_title(), m.invite_exists_text())}
		<a href={signInHref} class="mt-4 {linkClass}">{m.invite_to_sign_in()}</a>
	{:else if view === 'rate-limited'}
		{@render heading(m.invite_limited_title(), m.invite_limited_text())}
	{:else if view === 'signed-in'}
		{@render heading(m.invite_signed_in_title(), m.invite_signed_in_text({ who }))}
		<div class="mt-6">
			<Card>
				<div class="grid gap-4">
					<form method="GET" action={resolve('/')} class="grid">
						<Button type="submit">{m.invite_signed_in_continue()}</Button>
					</form>
					<form method="POST" action={resolve('/sign-out')} class="grid">
						<input type="hidden" name="redirectTo" value={page.url.pathname} />
						<Button type="submit" variant="secondary">{m.invite_signed_in_sign_out()}</Button>
					</form>
				</div>
			</Card>
		</div>
	{:else}
		{@render heading(m.invite_failed_title(), m.invite_failed_text())}
		<div class="mt-6">
			<Button variant="secondary" disabled={!hydrated.current} onclick={() => location.reload()}>
				{m.invite_retry()}
			</Button>
		</div>
	{/if}
</div>
