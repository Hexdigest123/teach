<script lang="ts">
	import { resolve } from '$app/paths';
	import { onMount, tick } from 'svelte';
	import { pageTitle } from '#lib/brand.ts';
	import Alert from '#lib/components/Alert.svelte';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import Field from '#lib/components/Field.svelte';
	import Input from '#lib/components/Input.svelte';
	import Link from '#lib/components/Link.svelte';
	import Notices from '#lib/components/Notices.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import type { Notice } from '#lib/components/types.ts';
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
	let notice = $state<Notice | null>(null);
	/** What to say once the passkey exists. */
	let addedText = $state('');
	/** The sign-in is too old to add a passkey; the person has to sign in again first. */
	let needsSignIn = $state(false);
	let typedName = $state('');
	let suggestedName = $state('');
	let heading = $state<HTMLElement | null>(null);

	const wait = $derived(!hydrated.current || busy);

	onMount(() => {
		passkeysAvailable = passkeysSupported();
		suggestedName = deviceName(navigator.userAgent) ?? '';
	});

	const problem = (text: string) => (notice = { tone: 'error', text });
	const info = (text: string) => (notice = { tone: 'info', text });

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
</script>

<svelte:head>
	<title>{pageTitle(step === 'added' ? m.welcome_done_title() : m.welcome_page_title())}</title>
</svelte:head>

{#snippet continueButton()}
	<form method="GET" action={resolve('/')} class="grid">
		<Button type="submit" iconEnd="chevron-right">{m.welcome_continue()}</Button>
	</form>
{/snippet}

<div class="mx-auto max-w-2xl">
	{#if step === 'added'}
		<PageHeader title={m.welcome_done_title()} focusable bind:ref={heading} />
		<div class="mt-6">
			<Card>
				<Alert tone="success">{addedText}</Alert>
				<div class="mt-4">
					{@render continueButton()}
				</div>
			</Card>
		</div>
	{:else}
		<PageHeader title={m.welcome_title({ name: data.name })} focusable bind:ref={heading}>
			<p class="text-ink">{m.welcome_ready()}</p>
		</PageHeader>
		<div class="mt-6">
			<Card>
				{#if passkeysAvailable}
					<form id="welcome-passkey" novalidate onsubmit={addPasskey}>
						<Field label={m.welcome_name_label()} hint={m.welcome_name_hint()}>
							<Input
								name="name"
								type="text"
								autocomplete="off"
								maxlength={60}
								placeholder={suggestedName}
								bind:value={typedName}
								readonly={busy}
								disabled={!hydrated.current}
							/>
						</Field>
						<Notices {notice} class="mt-4" />
					</form>
					<!-- Adding the passkey and leaving it for later stand side by side. -->
					<div class="mt-4 flex flex-wrap items-center gap-3">
						<Button type="submit" form="welcome-passkey" icon="passkey" disabled={wait}>
							{busy ? m.welcome_adding() : m.welcome_add()}
						</Button>
						<form method="GET" action={resolve('/')}>
							<Button type="submit" variant="quiet" disabled={busy}>{m.welcome_later()}</Button>
						</form>
						{#if needsSignIn}
							<Link href={resolve('/sign-in')} size="regular">{m.welcome_sign_in()}</Link>
						{/if}
					</div>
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
