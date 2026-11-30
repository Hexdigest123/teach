<script lang="ts">
	import Button from '../../Button.svelte';
	import CodeEditor from '../CodeEditor.svelte';

	let props: Record<string, unknown> = $props();
</script>

<CodeEditor label="Your function" {...props} />
<Button>After the editor</Button>
