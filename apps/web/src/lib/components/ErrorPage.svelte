<script lang="ts">
	import type { Snippet } from 'svelte';
	import { resolve } from '$app/paths';
	import { pageTitle } from '#lib/brand.ts';
	import { errorAction, errorKind, type ErrorKind } from '#lib/error-page.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { safeRedirectTarget } from '#lib/redirect.ts';
	import ErrorState from './ErrorState.svelte';

	interface Props {
		/** The status of the answer. It picks the words; the words of the server never reach the page. */
		status: number;
		/** What to show of the server's own message under the technical details, if anything. */
		message?: string;
		/** The place that was asked for: signing in leads back to it. */
		returnTo?: string;
		/** Dense is for review and admin screens. */
		size?: 'regular' | 'dense';
		/** The illustration slot, passed on to the error state. */
		illustration?: Snippet;
	}

	let { status, message = '', returnTo = '', size = 'regular', illustration }: Props = $props();

	const copy: Record<ErrorKind, { title: () => string; text: () => string; action: () => string }> =
		{
			'signed-out': {
				title: m.ui_error_signed_out_title,
				text: m.ui_error_signed_out_text,
				action: m.ui_error_signed_out_action
			},
			forbidden: {
				title: m.ui_error_forbidden_title,
				text: m.ui_error_forbidden_text,
				action: m.ui_error_forbidden_action
			},
			'not-found': {
				title: m.ui_error_not_found_title,
				text: m.ui_error_not_found_text,
				action: m.ui_error_not_found_action
			},
			'too-many': {
				title: m.ui_error_too_many_title,
				text: m.ui_error_too_many_text,
				action: m.ui_error_too_many_action
			},
			unavailable: {
				title: m.ui_error_unavailable_title,
				text: m.ui_error_unavailable_text,
				action: m.ui_error_unavailable_action
			},
			failed: {
				title: m.ui_error_failed_title,
				text: m.ui_error_failed_text,
				action: m.ui_error_failed_action
			}
		};

	const kind = $derived(errorKind(status));
	const action = $derived(errorAction(kind));

	const href = $derived.by(() => {
		if (action === 'home') return resolve('/');
		if (action !== 'sign-in') return undefined;
		const target = safeRedirectTarget(returnTo, '');
		return target === ''
			? resolve('/sign-in')
			: `${resolve('/sign-in')}?redirectTo=${encodeURIComponent(target)}`;
	});
	const icon = $derived(action === 'sign-in' ? 'sign-in' : action === 'home' ? 'home' : 'refresh');
</script>

<!--
	@component
	The page for an answer that is not a page: the sentence for what went
	wrong and the one thing to do next, chosen by the status alone. Signing in
	and the start page are links, anything else loads the page again. The
	technical details are the status, and with a message only where the caller
	passes one.
-->
<svelte:head>
	<title>{pageTitle(copy[kind].title())}</title>
</svelte:head>

<ErrorState
	{size}
	{illustration}
	title={copy[kind].title()}
	text={copy[kind].text()}
	retryLabel={copy[kind].action()}
	{href}
	{icon}
	onretry={() => location.reload()}
	detailsLabel={m.ui_error_details()}
	details={message ? m.ui_error_status_message({ status, message }) : m.ui_error_status({ status })}
/>
