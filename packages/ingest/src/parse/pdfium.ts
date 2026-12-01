import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { z } from 'zod';
import type { PdfReader, RasterPage } from './types';

const run = promisify(execFile);

const output = z.object({
	parser: z.string(),
	parser_version: z.string(),
	page_count: z.number().int(),
	pages: z.array(
		z.object({ number: z.number().int(), text: z.string(), image: z.string().regex(/^\d+\.png$/) })
	)
});

export interface PdfiumOptions {
	/** The uv project of `services/parser`. */
	projectDirectory?: string;
	/**
	 * The interpreter of an environment where `teach_parser` is installed. When it is given the
	 * reader runs it directly and never calls uv, which writes its environment and cache.
	 */
	python?: string;
	timeoutMs?: number;
}

/**
 * The PDF reader of the pipeline: runs `services/parser` (pypdfium2, PDFium inside the wheel,
 * no system package) in a process of its own with the file in a temporary directory. The
 * document never reaches a shell: the arguments are paths the code made.
 */
export async function createPdfiumReader(options: PdfiumOptions = {}): Promise<PdfReader> {
	const project =
		options.projectDirectory ??
		fileURLToPath(new URL('../../../../services/parser', import.meta.url));
	const timeout = options.timeoutMs ?? 180_000;
	const command = options.python ?? 'uv';
	const prefix = options.python ? [] : ['run', '--project', project, 'python'];
	const exec = (directory: string, args: string[]) =>
		run(command, [...prefix, '-I', '-m', 'teach_parser', ...args], {
			timeout,
			maxBuffer: 64 * 1024 * 1024,
			cwd: directory
		});
	// The name and the version go to the document row; ask the reader once.
	const probe = await mkdtemp(join(tmpdir(), 'teach-parser-probe-'));
	let version = 'unknown';
	try {
		const { stdout } = await exec(probe, ['--version']).catch(() => ({ stdout: '' }));
		if (stdout.trim() !== '') version = stdout.trim();
	} finally {
		await rm(probe, { recursive: true, force: true });
	}
	return {
		name: 'pdfium',
		version,
		async read(pdf) {
			const directory = await mkdtemp(join(tmpdir(), 'teach-parser-'));
			try {
				const file = join(directory, 'in.pdf');
				await writeFile(file, pdf);
				const { stdout } = await exec(directory, [file, join(directory, 'out')]);
				const parsed = output.parse(JSON.parse(stdout));
				const pages: RasterPage[] = [];
				for (const page of parsed.pages) {
					pages.push({
						number: page.number,
						text: page.text,
						image: new Uint8Array(await readFile(join(directory, 'out', page.image)))
					});
				}
				return pages;
			} finally {
				await rm(directory, { recursive: true, force: true });
			}
		}
	};
}
