import { defineConfig } from '@inlang/paraglide-js';

// Compiler options shared by the Vite plugin and the command line.
export default defineConfig({
	outdir: './src/lib/paraglide',
	emitTsDeclarations: true,
	// The locale comes from the cookie, then from the browser's languages, then German.
	strategy: ['cookie', 'preferredLanguage', 'baseLocale']
});
