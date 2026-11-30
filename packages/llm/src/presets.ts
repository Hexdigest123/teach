import type { ModelRole, ProviderKind } from './types';

/**
 * A preset of model slots: one model per role for one provider kind. It is data. Updating it
 * is an edit of this file and a new `version`; nothing else in the code names a model.
 */
export interface SlotPreset {
	id: string;
	/** The provider kind whose providers the preset can be applied to. */
	kind: ProviderKind;
	/** The date of the research, which is also the version. */
	version: string;
	/**
	 * How the model ids were checked. `docs`: against the provider's documentation and a public
	 * catalogue on the date above. They are not checked against the live model list of an account,
	 * because no key was available; the preview checks them against the list of the chosen provider.
	 */
	checked: 'docs' | 'unverified';
	sources: readonly string[];
	slots: Readonly<Record<ModelRole, string>>;
}

/**
 * The Mistral preset, researched on 2026-11-30 (reasons per slot in docs/04):
 * - mistral-large-4 (v26.10, 1M context, multimodal, instruct and reasoning in one model)
 *   serves every role that needs strong reasoning or reading a page image; the formaliser has
 *   no Leanstral to use, because both Leanstral versions are retired.
 * - mistral-small-2603 (Small 4, 262k context, multimodal, fast) serves the two fast roles.
 * - mistral-embed (1024 dimensions) is the embedding model; the ingest package needs 1024.
 */
export const mistralPreset: SlotPreset = {
	id: 'mistral',
	kind: 'mistral',
	version: '2026-11-30',
	checked: 'docs',
	sources: [
		'https://docs.mistral.ai/models/overview',
		'https://docs.mistral.ai/getting-started/changelog/',
		'https://docs.mistral.ai/api/endpoint/models',
		'https://models.dev/api.json'
	],
	slots: {
		author: 'mistral-large-4',
		validator: 'mistral-large-4',
		tutor: 'mistral-small-2603',
		explainer: 'mistral-small-2603',
		grader: 'mistral-large-4',
		vision: 'mistral-large-4',
		formaliser: 'mistral-large-4',
		embed: 'mistral-embed'
	}
};

export const slotPresets: readonly SlotPreset[] = [mistralPreset];
