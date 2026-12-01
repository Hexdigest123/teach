import { render } from 'vitest-browser-svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FileOutcome } from '#lib/server/courses/sources.ts';
import UploadForm from './UploadForm.svelte';

vi.mock('$app/forms', () => ({ deserialize: (text: string) => JSON.parse(text) as unknown }));
vi.mock('$app/navigation', () => ({ invalidateAll: () => Promise.resolve() }));

/** The server: answers each upload request with the next list of outcomes. */
class FakeRequest {
	static answers: FileOutcome[][] = [];
	upload: { onprogress: ((event: ProgressEvent) => void) | null } = { onprogress: null };
	onload: (() => void) | null = null;
	onerror: (() => void) | null = null;
	responseText = '';
	open() {}
	setRequestHeader() {}
	send() {
		const outcomes = FakeRequest.answers.shift() ?? [];
		this.responseText = JSON.stringify({ type: 'success', status: 200, data: { outcomes } });
		setTimeout(() => this.onload?.(), 0);
	}
}

const props = {
	courseId: 'course-1',
	accept: ['.zip', '.pdf'],
	limits: { maxFileBytes: 50 * 1024 * 1024, maxFiles: 20 },
	existingRoles: []
};
const zip = () => new File([Uint8Array.from([0x50, 0x4b, 3, 4])], 'Clustering.zip');

beforeEach(() => vi.stubGlobal('XMLHttpRequest', FakeRequest));
afterEach(() => vi.unstubAllGlobals());

describe('UploadForm', () => {
	it('says which files of an archive were refused, sums up the ones the course has, and keeps the archive listed', async () => {
		FakeRequest.answers = [
			[
				{ name: 'Clustering/exercise/run.py', status: 'stored', kind: 'sheet', examRole: null },
				{ name: 'Clustering/a.pdf', status: 'duplicate' },
				{ name: 'Clustering/b.pdf', status: 'duplicate' },
				{ name: 'Clustering/tool.exe', status: 'refused', problem: 'unsupported_type' }
			]
		];
		const screen = await render(UploadForm, props);
		await screen.getByLabelText(/^(Files|Dateien)$/).upload(zip());
		await screen.getByRole('button', { name: /^(Upload|Hochladen)$/ }).click();

		await expect
			.element(screen.getByText(/Clustering\/tool\.exe: (this type|Diese Art)/))
			.toBeVisible();
		await expect
			.element(screen.getByText(/^2 (files of|Dateien aus) Clustering\.zip/))
			.toBeVisible();
		expect(screen.getByText(/Clustering\/a\.pdf/).elements()).toHaveLength(0);
		await expect.element(screen.getByRole('table')).toBeVisible();
	});

	it('takes an archive off the list once all of its files are stored', async () => {
		FakeRequest.answers = [
			[
				{ name: 'Clustering/a.pdf', status: 'stored', kind: 'sheet', examRole: null },
				{ name: 'Clustering/b.py', status: 'stored', kind: 'solution', examRole: null }
			]
		];
		const screen = await render(UploadForm, props);
		await screen.getByLabelText(/^(Files|Dateien)$/).upload(zip());
		await expect.element(screen.getByRole('table')).toBeVisible();
		await screen.getByRole('button', { name: /^(Upload|Hochladen)$/ }).click();
		await expect.element(screen.getByRole('table')).not.toBeInTheDocument();
		expect(screen.getByRole('alert').elements()).toHaveLength(0);
	});
});
