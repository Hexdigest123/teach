import { getLocale } from '#lib/paraglide/runtime.js';
import { renderMarkdown, type ContentLanguage } from '#lib/server/markdown.ts';
import type { PageServerLoad } from './$types';
import de from './sample.de.md?raw';
import en from './sample.en.md?raw';

const samples: Record<ContentLanguage, string> = { de, en };

export const load: PageServerLoad = () => {
	const language = getLocale();
	return { language, sample: renderMarkdown(samples[language], language) };
};
