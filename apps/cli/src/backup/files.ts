import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, lstatSync, readdirSync, type Stats } from 'node:fs';
import { join } from 'node:path';

export interface Tree {
	files: number;
	bytes: number;
}

/** How many files a directory holds, at any depth, and how many bytes they have together. Links are not followed. */
export function measureTree(root: string): Tree {
	const tree: Tree = { files: 0, bytes: 0 };
	const walk = (directory: string): void => {
		for (const entry of readdirSync(directory)) {
			const path = join(directory, entry);
			const stat: Stats = lstatSync(path);
			if (stat.isDirectory()) walk(path);
			else if (stat.isFile()) {
				tree.files += 1;
				tree.bytes += stat.size;
			}
		}
	};
	walk(root);
	return tree;
}

export function sha256(path: string): Promise<string> {
	return new Promise((resolve, reject) => {
		const hash = createHash('sha256');
		createReadStream(path)
			.on('data', (chunk) => hash.update(chunk))
			.on('error', reject)
			.on('end', () => resolve(hash.digest('hex')));
	});
}

/** Runs tar with no shell; resolves with its error output when it failed, and undefined when it did well. */
function tar(args: readonly string[]): Promise<string | undefined> {
	return new Promise((resolve) => {
		const child = spawn('tar', args, { stdio: ['ignore', 'ignore', 'pipe'] });
		let stderr = '';
		child.stderr.on(
			'data',
			(chunk: Buffer) => (stderr = (stderr + chunk.toString()).slice(-2_048))
		);
		child.on('error', (error) => resolve(`tar could not be run: ${error.message}`));
		child.on('close', (code) =>
			resolve(code === 0 ? undefined : stderr.trim() || `tar exited with ${code}`)
		);
	});
}

/** Packs the content of a directory, with its permissions, into a compressed archive. */
export const packTree = (root: string, archive: string) =>
	tar(['--create', '--gzip', '--file', archive, '--directory', root, '.']);

/** Unpacks an archive made by `packTree` into a directory that exists. */
export const unpackTree = (archive: string, target: string) =>
	tar(['--extract', '--gzip', '--file', archive, '--directory', target, '--no-same-owner']);
