import { writeFileSync } from 'node:fs';
import { prompts } from './registry';

// Writes versions.json: one line per prompt with its version and hash. Run it after you
// bumped the version of a prompt whose fragments or output schema you changed.
const lock = Object.fromEntries(
	Object.values(prompts).map((prompt) => [
		prompt.id,
		{ version: prompt.version, hash: prompt.hash }
	])
);
writeFileSync(
	new URL('../versions.json', import.meta.url),
	`${JSON.stringify(lock, null, '\t')}\n`
);
console.log(`Locked ${Object.keys(lock).length} prompts`);
