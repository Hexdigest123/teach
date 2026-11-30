<script lang="ts">
	import { resolve } from '$app/paths';
	import { onMount, tick } from 'svelte';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import { deviceName } from '#lib/device-name.ts';
	import { formatWait } from '#lib/format-wait.ts';
	import { useHydrated } from '#lib/hydrated.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { passkeysSupported, registerPasskey } from '#lib/passkey-client.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const hydrated = useHydrated();

	/** offer: the passkey is asked for. added: it exists now, or did already. */
	let step = $state<'offer' | 'added'>('offer');
	let busy = $state(false);
	let passkeysAvailable = $state(true);
	let notice = $state<{ kind: 'error' | 'info'; text: string } | null>(null);
	/** What to say once the passkey exists. */
	let addedText = $state('');
	/** The sign-in is too old to add a passkey; the person has to sign in again first. */
	let needsSignIn = $state(false);
	let typedName = $state('');
	let suggestedName = $state('');
	let heading = $state<HTMLHeadingElement>();

	const wait = $derived(!hydrated.current || busy);

	onMount(() => {
		passkeysAvailable = passkeysSupported();
		suggestedName = deviceName(navigator.userAgent) ?? '';
	});

	const problem = (text: string) => (notice = { kind: 'error', text });
	const info = (text: string) => (notice = { kind: 'info', text });

	async function added(text: string) {
		notice = null;
		addedText = text;
		step = 'added';
		await tick();
		heading?.focus();
	}

	async function addPasskey(event: SubmitEvent) {
		event.preventDefault();
		if (wait) return;
		busy = true;
		notice = null;
		const result = await registerPasskey({ name: typedName.trim() || suggestedName });
		busy = false;
		if (result.ok) return added(m.welcome_done_text());
		switch (result.reason) {
			case 'already_registered':
				return added(m.welcome_already());
			case 'unsupported':
				passkeysAvailable = false;
				return;
			case 'cancelled':
				return info(m.welcome_cancelled());
			case 'rate_limited':
				return problem(
					result.retryAfterSeconds === undefined
						? m.welcome_rate_limited_later()
						: m.welcome_rate_limited({ wait: formatWait(result.retryAfterSeconds, getLocale()) })
				);
			case 'no_session':
				needsSignIn = true;
				return problem(m.welcome_no_session());
			default:
				return problem(m.welcome_failed());
		}
	}

	const fieldClass =
		'min-h-12 w-full rounded-control border-2 border-line-strong bg-surface-raised px-3 text-ink';
	const noticeClass =
		'mt-4 flex items-start gap-3 rounded-control border-2 border-line-strong bg-surface-sunken px-3 py-2 text-ink';
	const markerClass =
		'mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full border-2 border-ink text-sm leading-none font-black';
	const linkClass =
		'inline-flex min-h-11 items-center font-bold text-accent-text underline underline-offset-2';
</script>

<svelte:head>
	<title>{step === 'added' ? m.welcome_done_title() : m.welcome_page_title()} · teach</title>
</svelte:head>

<!--
	Two standing regions, so that a message is announced when it arrives: errors
	at once, information when the person is idle. The marker carries the kind in
	a shape, and in a word for assistive technology, not in a colour.
-->
{#snippet notices()}
	<div role="status">
		{#if notice?.kind === 'info'}
			<p class={noticeClass}>
				<span class={markerClass} aria-hidden="true">i</span>
				<span>{notice.text}</span>
			</p>
		{/if}
	</div>
	<div role="alert">
		{#if notice?.kind === 'error'}
			<p class={noticeClass}>
				<span class={markerClass} aria-hidden="true">!</span>
				<span>{notice.text}</span>
			</p>
		{/if}
	</div>
{/snippet}

{#snippet continueButton()}
	<form method="GET" action={resolve('/')} class="grid">
		<Button type="submit">{m.welcome_continue()}</Button>
	</form>
{/snippet}

<div class="mx-auto max-w-md">
	{#if step === 'added'}
		<h1 class="text-display" tabindex="-1" bind:this={heading}>{m.welcome_done_title()}</h1>
		<div class="mt-6">
			<Card>
				<p role="status">{addedText}</p>
				<div class="mt-4">
					{@render continueButton()}
				</div>
			</Card>
		</div>
	{:else}
		<h1 class="text-display [overflow-wrap:anywhere]" tabindex="-1" bind:this={heading}>
			{m.welcome_title({ name: data.name })}
		</h1>
		<p class="mt-3 text-ink">{m.welcome_ready()}</p>
		<p class="mt-3 text-ink-muted">{m.welcome_passkey()}</p>
		<div class="mt-6">
			<Card>
				{#if passkeysAvailable}
					<form novalidate onsubmit={addPasskey}>
						<div class="grid gap-1.5">
							<label for="passkey-name" class="font-medium">{m.welcome_name_label()}</label>
							<input
								id="passkey-name"
								name="name"
								type="text"
								autocomplete="off"
								maxlength="60"
								placeholder={suggestedName}
								aria-describedby="passkey-name-hint"
								class="{fieldClass} placeholder:text-ink-muted"
								bind:value={typedName}
								readonly={busy}
								disabled={!hydrated.current}
							/>
							<p id="passkey-name-hint" class="text-caption text-ink-muted">
								{m.welcome_name_hint()}
							</p>
						</div>
						{@render notices()}
						<div class="mt-4 grid gap-2">
							<Button type="submit" disabled={wait}>
								{busy ? m.welcome_adding() : m.welcome_add()}
							</Button>
							{#if needsSignIn}
								<a href={resolve('/sign-in')} class={linkClass}>{m.welcome_sign_in()}</a>
							{/if}
						</div>
					</form>
					<form method="GET" action={resolve('/')} class="mt-4 grid">
						<Button type="submit" variant="quiet" disabled={busy}>{m.welcome_later()}</Button>
					</form>
					<p class="mt-2 text-caption text-ink-muted">{m.welcome_later_hint()}</p>
				{:else}
					<p>{m.welcome_unsupported()}</p>
					<div class="mt-4">
						{@render continueButton()}
					</div>
				{/if}
			</Card>
		</div>
	{/if}
</div>
