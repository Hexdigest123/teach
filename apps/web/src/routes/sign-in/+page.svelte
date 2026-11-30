<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { pageTitle } from '#lib/brand.ts';
	import Alert from '#lib/components/Alert.svelte';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import Field from '#lib/components/Field.svelte';
	import Input from '#lib/components/Input.svelte';
	import Logo from '#lib/components/Logo.svelte';
	import { formatWait } from '#lib/format-wait.ts';
	import { useHydrated } from '#lib/hydrated.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import {
		authenticateWithPasskey,
		conditionalMediationSupported,
		passkeysSupported,
		registerPasskey
	} from '#lib/passkey-client.ts';
	import { requestCode, signInWithCode } from './email-code.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const hydrated = useHydrated();

	/**
	 * email: the first step. code: the six digits from the mail. prompt: after a
	 * sign-in with a code, once, the offer of a passkey. added: the offer is
	 * answered. leaving: signed in and on the way to where the person wanted to go.
	 */
	let step = $state<'email' | 'code' | 'prompt' | 'added' | 'leaving'>('email');
	let email = $state('');
	let code = $state('');
	/** The address the code was asked for, as it was typed. */
	let address = $state('');
	let busy = $state<'passkey' | 'sending' | 'checking' | 'adding' | null>(null);
	let notice = $state<{ kind: 'error' | 'info'; text: string } | null>(null);
	/** Wrong codes since the last one was sent. The server counts them, but does not say how many. */
	let wrongCodes = $state(0);
	let passkeysAvailable = $state(true);

	let codeInput = $state<HTMLInputElement | null>(null);
	let promptHeading = $state<HTMLHeadingElement>();

	const spent = $derived(wrongCodes >= data.codeAttempts);
	const wait = $derived(!hydrated.current || busy !== null);

	const problem = (text: string) => (notice = { kind: 'error', text });
	const info = (text: string) => (notice = { kind: 'info', text });

	function tooManyTries(retryAfterSeconds: number | undefined): string {
		return retryAfterSeconds === undefined
			? m.auth_error_rate_limited_later()
			: m.auth_error_rate_limited({ wait: formatWait(retryAfterSeconds, getLocale()) });
	}

	function leave() {
		step = 'leaving';
		autofill?.abort();
		window.location.assign(data.redirectTo);
	}

	// A passkey offered in the autofill of the email field. The ceremony waits
	// for the person to pick one; every other action ends it and starts it again
	// when it is over. After a failure it starts again when the field gets focus.
	let autofill: AbortController | undefined;
	let autofillIdle = false;

	async function startAutofill() {
		if (step !== 'email' || !(await conditionalMediationSupported())) return;
		autofill?.abort();
		const controller = new AbortController();
		autofill = controller;
		autofillIdle = false;
		const result = await authenticateWithPasskey({ autofill: true, signal: controller.signal });
		if (controller.signal.aborted) return;
		if (result.ok) return leave();
		autofillIdle = true;
		if (result.reason === 'rate_limited') problem(tooManyTries(result.retryAfterSeconds));
		else if (result.reason === 'failed') problem(m.auth_error_passkey_failed());
	}

	onMount(() => {
		passkeysAvailable = passkeysSupported();
		void startAutofill();
		return () => autofill?.abort();
	});

	async function signInWithPasskey() {
		if (wait) return;
		autofill?.abort();
		busy = 'passkey';
		notice = null;
		const result = await authenticateWithPasskey();
		busy = null;
		if (result.ok) return leave();
		if (result.reason === 'rate_limited') problem(tooManyTries(result.retryAfterSeconds));
		else if (result.reason === 'unsupported') problem(m.auth_passkey_unsupported());
		else if (result.reason === 'failed') problem(m.auth_error_passkey_failed());
		void startAutofill();
	}

	async function askForCode(to: string): Promise<boolean> {
		busy = 'sending';
		notice = null;
		const result = await requestCode(to);
		busy = null;
		if (result.ok) {
			wrongCodes = 0;
			code = '';
			return true;
		}
		if (result.reason === 'rate_limited') problem(tooManyTries(result.retryAfterSeconds));
		else if (result.reason === 'invalid_email') problem(m.auth_error_email_invalid());
		else problem(m.auth_error_generic());
		return false;
	}

	async function sendCode(event: SubmitEvent) {
		event.preventDefault();
		if (wait) return;
		const typed = email.trim();
		if (typed === '') {
			problem(m.auth_error_email_missing());
			return;
		}
		if (!/^[^\s@]+@[^\s@]+$/.test(typed)) {
			problem(m.auth_error_email_invalid());
			return;
		}
		autofill?.abort();
		if (!(await askForCode(typed))) {
			void startAutofill();
			return;
		}
		address = typed;
		step = 'code';
		await tick();
		codeInput?.focus();
	}

	async function resend() {
		if (wait) return;
		if (await askForCode(address)) info(m.auth_code_resent({ email: address }));
		codeInput?.focus();
	}

	function otherAddress() {
		notice = null;
		step = 'email';
		void startAutofill();
	}

	function keepDigits(event: Event & { currentTarget: HTMLInputElement }) {
		code = event.currentTarget.value.replace(/\D/g, '').slice(0, 6);
		event.currentTarget.value = code;
	}

	function wrongCodeNotice(): string {
		const remaining = data.codeAttempts - wrongCodes;
		return `${m.auth_error_code_wrong()} ${
			remaining > 0 ? m.auth_attempts_left({ remaining }) : m.auth_error_code_spent()
		}`;
	}

	// Once for each browser session, whatever the answer was.
	const promptedKey = 'teach.passkey-offered';
	function wasOffered(): boolean {
		try {
			return sessionStorage.getItem(promptedKey) !== null;
		} catch {
			return false;
		}
	}
	function rememberOffer() {
		try {
			sessionStorage.setItem(promptedKey, '1');
		} catch {
			// Storage is blocked: the offer comes again with the next page load.
		}
	}

	async function checkCode(event: SubmitEvent) {
		event.preventDefault();
		if (wait || spent) return;
		if (!/^\d{6}$/.test(code)) {
			problem(m.auth_error_code_format());
			return;
		}
		busy = 'checking';
		notice = null;
		const result = await signInWithCode(address, code);
		busy = null;
		if (result.ok) {
			if (!passkeysAvailable || wasOffered()) return leave();
			rememberOffer();
			step = 'prompt';
			await tick();
			promptHeading?.focus();
			return;
		}
		switch (result.reason) {
			case 'wrong_code':
				wrongCodes += 1;
				problem(wrongCodeNotice());
				code = '';
				break;
			case 'too_many_attempts':
				wrongCodes = data.codeAttempts;
				problem(`${m.auth_error_code_wrong()} ${m.auth_error_code_spent()}`);
				break;
			case 'rate_limited':
				problem(tooManyTries(result.retryAfterSeconds));
				break;
			default:
				problem(m.auth_error_generic());
		}
		await tick();
		codeInput?.focus();
	}

	async function addPasskey() {
		if (wait) return;
		busy = 'adding';
		notice = null;
		const result = await registerPasskey();
		busy = null;
		if (result.ok) {
			info(m.auth_prompt_done());
			step = 'added';
		} else if (result.reason === 'already_registered') {
			info(m.auth_prompt_already());
			step = 'added';
		} else if (result.reason === 'rate_limited') {
			problem(tooManyTries(result.retryAfterSeconds));
		} else if (result.reason !== 'cancelled') {
			problem(m.auth_prompt_failed());
		}
	}
</script>

<svelte:head>
	<title>{pageTitle(m.auth_sign_in_title())}</title>
</svelte:head>

<!--
	Two standing regions, so that a message is announced when it arrives: errors
	at once, information when the person is idle. The alerts inside them have no
	role of their own, and say what kind they are by their icon.
-->
{#snippet notices()}
	<div role="status">
		{#if notice?.kind === 'info'}
			<Alert tone="info" live="off" class="mt-4">{notice.text}</Alert>
		{/if}
	</div>
	<div role="alert">
		{#if notice?.kind === 'error'}
			<Alert tone="error" live="off" class="mt-4">{notice.text}</Alert>
		{/if}
	</div>
{/snippet}

<div class="mx-auto max-w-md">
	{#if step === 'email'}
		<div class="mb-6">
			<Logo size="lg" />
		</div>
		<h1 class="text-display">{m.auth_sign_in_title()}</h1>
		<p class="mt-3 text-ink-muted">{m.auth_sign_in_intro()}</p>
		<div class="mt-6">
			<Card>
				<form novalidate onsubmit={sendCode}>
					<Field label={m.auth_email_label()}>
						<Input
							name="email"
							type="email"
							inputmode="email"
							autocomplete="username webauthn"
							autocapitalize="none"
							spellcheck={false}
							required
							bind:value={email}
							readonly={busy !== null}
							disabled={!hydrated.current}
							onfocus={() => {
								if (autofillIdle) void startAutofill();
							}}
						/>
					</Field>
					{@render notices()}
					<div class="mt-4 grid gap-4">
						{#if passkeysAvailable}
							<Button type="button" fullWidth disabled={wait} onclick={signInWithPasskey}>
								{busy === 'passkey' ? m.auth_passkey_waiting() : m.auth_passkey_button()}
							</Button>
						{:else}
							<p class="text-caption text-ink-muted">{m.auth_passkey_unsupported()}</p>
						{/if}
						<p class="text-center text-caption text-ink-muted" aria-hidden="true">{m.auth_or()}</p>
						<Button type="submit" variant="secondary" fullWidth disabled={wait}>
							{busy === 'sending' ? m.auth_code_sending() : m.auth_code_request()}
						</Button>
					</div>
				</form>
			</Card>
		</div>
	{:else if step === 'code'}
		<h1 class="text-display">{m.auth_code_title()}</h1>
		<p id="code-help" class="mt-3 [overflow-wrap:anywhere] text-ink-muted">
			{m.auth_code_sent({ email: address, minutes: data.codeValidMinutes })}
		</p>
		<div class="mt-6">
			<Card>
				<form novalidate onsubmit={checkCode}>
					<Field label={m.auth_code_label()} describedby="code-help">
						<Input
							variant="code"
							name="code"
							type="text"
							inputmode="numeric"
							autocomplete="one-time-code"
							maxlength={6}
							pattern="[0-9]*"
							required
							bind:ref={codeInput}
							bind:value={code}
							oninput={keepDigits}
							readonly={busy !== null || spent}
						/>
					</Field>
					{@render notices()}
					<div class="mt-4">
						<Button type="submit" fullWidth disabled={wait || spent}>
							{busy === 'checking' ? m.auth_code_checking() : m.auth_code_submit()}
						</Button>
					</div>
				</form>
				<div class="mt-4 flex flex-wrap gap-x-2">
					<Button variant="quiet" disabled={wait} onclick={resend}>
						{busy === 'sending' ? m.auth_code_sending() : m.auth_code_resend()}
					</Button>
					<Button variant="quiet" disabled={wait} onclick={otherAddress}>
						{m.auth_code_other_address()}
					</Button>
				</div>
			</Card>
		</div>
	{:else if step === 'prompt'}
		<h1 class="text-display" tabindex="-1" bind:this={promptHeading}>{m.auth_prompt_title()}</h1>
		<p class="mt-3 text-ink-muted">{m.auth_prompt_text()}</p>
		<div class="mt-6">
			<Card>
				{@render notices()}
				<div class="mt-4 grid gap-4">
					<Button fullWidth disabled={wait} onclick={addPasskey}>
						{busy === 'adding' ? m.auth_prompt_adding() : m.auth_prompt_add()}
					</Button>
					<Button variant="quiet" fullWidth disabled={busy === 'adding'} onclick={leave}>
						{m.auth_prompt_skip()}
					</Button>
				</div>
			</Card>
		</div>
	{:else if step === 'added'}
		<h1 class="text-display">{m.auth_prompt_done_title()}</h1>
		<div class="mt-6">
			<Card>
				{@render notices()}
				<div class="mt-4">
					<Button fullWidth onclick={leave}>{m.auth_prompt_continue()}</Button>
				</div>
			</Card>
		</div>
	{:else}
		<h1 class="text-display">{m.auth_leaving()}</h1>
	{/if}
</div>
