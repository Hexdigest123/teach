<script lang="ts">
	import { page } from '$app/state';
	import { technicalMessage } from '#lib/error-page.ts';
	import ErrorPage from '../ErrorPage.svelte';
	import Illustration from '../mascot/Illustration.svelte';
</script>

<!--
	@component
	The error page of a screen of a course: the shared one with the drawing of the mascot, glad
	to try again and never alarmed. The words come from the status of the answer.
-->
<ErrorPage
	status={page.status}
	message={technicalMessage(page.error?.message)}
	returnTo={page.url.pathname + page.url.search}
>
	{#snippet illustration()}<Illustration kind="error" />{/snippet}
</ErrorPage>
