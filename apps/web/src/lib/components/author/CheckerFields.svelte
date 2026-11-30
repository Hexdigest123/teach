<script lang="ts">
	import Field from '#lib/components/Field.svelte';
	import Select from '#lib/components/Select.svelte';
	import Textarea from '#lib/components/Textarea.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { problemOf, type FormResult } from './problems.ts';

	interface Props {
		primitives: string[];
		primitive: string;
		options: string;
		form?: FormResult | null;
		/** Says how `expected` is filled for a template: from the solver. */
		template?: boolean;
	}

	let { primitives, primitive, options, form = null, template = false }: Props = $props();

	const choices = $derived(primitives.map((name) => ({ value: name, label: name })));
</script>

<div class="grid items-start gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
	<Field label={m.author_field_checker()} error={problemOf(form, 'checkerPrimitive')}>
		<Select name="checkerPrimitive" size="dense" options={choices} value={primitive} />
	</Field>
	<Field
		label={m.author_field_checker_options()}
		hint={template ? `${m.author_field_checker_hint()} {"$param": "A"}` : undefined}
		error={problemOf(form, 'checkerOptions')}
	>
		<Textarea
			name="checkerOptions"
			rows={4}
			spellcheck={false}
			class="font-mono text-caption"
			value={options}
		/>
	</Field>
</div>
