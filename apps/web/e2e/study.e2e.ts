import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { createDb } from '@teach/db';
import { m2Items, seedM2Course } from '@teach/db/seeds';
import { parseEnv } from '@teach/config';
import { createAccount, ownAddress } from './admin-support.ts';
import { e2eServiceUrls } from './environment.ts';
import { signInWithoutPage } from './support.ts';

// The milestone's integration test, M2: the course of twenty-one hand-written tasks is worked
// through in check mode in a real browser, with the real verifier and the real runner, which
// this file starts. It covers every answer type, the verdict panel and its source, the first
// wrong line, a skipped task, code that is checked by tests, the keyboard path, the sheet on a
// phone, and the time a typical check takes from the click to the verdict.

const root = path.resolve(import.meta.dirname, '../../..');
const urls = e2eServiceUrls(Number(process.env.E2E_PORT ?? 4173));
const started: ChildProcess[] = [];
const verifierCommand = ['run', '--directory', 'services/verifier', 'python', '-m', 'verifier'];
const verifierEnv = () => {
	const { hostname, port } = new URL(urls.verifier);
	return { VERIFIER_HOST: hostname, VERIFIER_PORT: port, VERIFIER_WORKERS: '2' };
};
/** The verifier of this run, when this file started it: the slow path stops it and starts it again. */
let ownVerifier: ChildProcess | undefined;

async function healthy(url: string): Promise<boolean> {
	try {
		return (await fetch(`${url}/health`, { signal: AbortSignal.timeout(1000) })).ok;
	} catch {
		return false;
	}
}

async function start(
	name: string,
	url: string,
	command: string[],
	env: Record<string, string>
): Promise<ChildProcess | undefined> {
	if (await healthy(url)) return undefined;
	const child = spawn('uv', command, {
		cwd: root,
		env: { ...process.env, ...env },
		stdio: ['ignore', 'ignore', 'inherit']
	});
	started.push(child);
	const deadline = Date.now() + 100_000;
	while (!(await healthy(url))) {
		if (child.exitCode !== null) throw new Error(`The ${name} exited while starting`);
		if (Date.now() > deadline) throw new Error(`The ${name} did not start`);
		await new Promise((resolve) => setTimeout(resolve, 250));
	}
	return child;
}

test.beforeAll(async () => {
	test.setTimeout(240_000);
	const runner = new URL(urls.runner);
	const [verifier] = await Promise.all([
		start('verifier', urls.verifier, verifierCommand, verifierEnv()),
		start(
			'runner',
			urls.runner,
			['run', '--project', 'services/runner', 'python', '-m', 'runner'],
			{ REQUIRE_SANDBOX: 'false', RUNNER_HOST: runner.hostname, RUNNER_PORT: runner.port }
		)
	]);
	ownVerifier = verifier;
	// The worker of the queued checks and of the explanations, on the database and the Redis of this run.
	const worker = spawn('bun', ['src/main.ts'], {
		cwd: path.join(root, 'apps/worker'),
		env: { ...process.env, VERIFIER_URL: urls.verifier, RUNNER_URL: urls.runner },
		// Its log is of no use here: the explanations fail for want of a provider, as they should.
		stdio: 'ignore'
	});
	started.push(worker);
});

test.afterAll(async () => {
	for (const child of started) child.kill('SIGTERM');
	await Promise.all(
		started.map((child) =>
			child.exitCode !== null
				? Promise.resolve()
				: new Promise((resolve) => child.once('exit', resolve))
		)
	);
});

// ---- Entering an answer, by the kind of input ----

/** Words of both languages: the tests speak German, the buttons are found in either. */
const words = {
	submit: /^(Abgeben|Submit)$/i,
	skip: /^(Überspringen|Skip)$/i,
	next: /^(Nächste Aufgabe|Next task)$/i,
	finish: /^(Abschließen|Finish)$/i,
	answer: /Deine Antwort|Your answer/i,
	addStep: /Schritt hinzufügen|Add step/i,
	wrongLine: /Erste falsche Zeile|First wrong line/,
	checking: /Prüfung|Vergleich|Dein Code|Checking|Comparing|Running/i
};

async function mathReady(page: Page): Promise<void> {
	await page.waitForFunction(() => customElements.get('math-field') !== undefined);
}

/** The editor reports on input; setting the value is how a test enters a formula without key timing. */
async function setMath(page: Page, index: number, latex: string): Promise<void> {
	await mathReady(page);
	await page
		.locator('math-field')
		.nth(index)
		.evaluate((element, value) => {
			(element as HTMLElement & { value: string }).value = value;
			element.dispatchEvent(new Event('input', { bubbles: true }));
		}, latex);
}

const group = (page: Page): Locator => page.getByRole('group', { name: words.answer });

async function moveUp(page: Page, label: RegExp): Promise<void> {
	await page
		.getByRole('button', { name: new RegExp(`(Nach oben|Move up): .*${label.source}`) })
		.click();
}

interface Entry {
	/** The right answer, then the wrong one for the tasks the spec answers wrongly. */
	right: (page: Page) => Promise<void>;
	wrong?: (page: Page) => Promise<void>;
}

const formula = (latex: string): Entry => ({ right: (page) => setMath(page, 0, latex) });

const entries: Record<string, Entry> = {
	'number-integer': formula('7'),
	'number-fraction': formula('\\frac{11}{12}'),
	'probability-die': formula('\\frac{1}{2}'),
	'expression-expand': formula('x^2+4x+4'),
	'function-derivative': formula('\\sin(x)+x\\cos(x)'),
	'set-roots': formula('\\lbrace-2,2\\rbrace'),
	'interval-abs': formula('\\left[-3,3\\right]'),
	'matrix-transpose': {
		right: async (page) => {
			for (const [index, latex] of ['1', '3', '2', '4'].entries())
				await setMath(page, index, latex);
		}
	},
	'matrix-product': {
		right: async (page) => {
			for (const [index, latex] of ['3', '1', '6', '4'].entries())
				await setMath(page, index, latex);
		}
	},
	'matrix-invertible': {
		right: async (page) => {
			for (const [index, latex] of ['1', '0', '0', '1'].entries())
				await setMath(page, index, latex);
		}
	},
	'steps-simplify': {
		right: async (page) => {
			const lines = ['(x+1)^2-(x^2+1)', 'x^2+2x+1-x^2-1', '2x'];
			for (let index = 1; index < lines.length; index += 1) {
				await page.getByRole('button', { name: words.addStep }).click();
			}
			for (const [index, latex] of lines.entries()) await setMath(page, index, latex);
		},
		// The second line is wrong: the first wrong line is line 2.
		wrong: async (page) => {
			await page.getByRole('button', { name: words.addStep }).click();
			await setMath(page, 0, '(x+1)^2-(x^2+1)');
			await setMath(page, 1, '3x');
		}
	},
	'steps-equation': {
		right: async (page) => {
			const lines = ['2x+3=11', '2x=8', 'x=4'];
			for (let index = 1; index < lines.length; index += 1) {
				await page.getByRole('button', { name: words.addStep }).click();
			}
			for (const [index, latex] of lines.entries()) await setMath(page, index, latex);
		}
	},
	'choice-derivative': {
		right: async (page) => {
			await group(page).getByRole('radio').nth(1).check({ force: true });
		}
	},
	'choice-primes': {
		right: async (page) => {
			await group(page).getByRole('checkbox').nth(0).check({ force: true });
			await group(page).getByRole('checkbox').nth(2).check({ force: true });
		}
	},
	'choice-invertible': {
		right: async (page) => {
			await group(page).getByRole('radio').nth(2).check({ force: true });
		}
	},
	'ordering-gauss': {
		right: async (page) => {
			// From Reduce, Write, Back-substitute, Choose to Write, Choose, Reduce, Back-substitute.
			await moveUp(page, /Write the augmented/);
			await moveUp(page, /Choose the first pivot/);
			await moveUp(page, /Choose the first pivot/);
		}
	},
	'ordering-sizes': {
		right: async (page) => {
			await moveUp(page, /frac\{1\}\{3\}/);
			await moveUp(page, /0\.5/);
		}
	},
	'gaps-determinant': {
		right: async (page) => {
			await page.getByLabel(/Lücke 1 von 2|Gap 1 of 2/).fill('-2');
			await page.getByLabel(/Lücke 2 von 2|Gap 2 of 2/).fill('5');
		}
	},
	'gaps-convex': {
		right: async (page) => {
			await page.getByRole('combobox', { name: /Lücke 1 von 2|Gap 1 of 2/ }).click();
			await page.getByRole('option', { name: 'convex' }).click();
			await page.getByLabel(/Lücke 2 von 2|Gap 2 of 2/).fill('0');
		}
	},
	'code-square': {
		right: async (page) => {
			await typeCode(page, 'def square(x):\n    return x * x\n');
		}
	},
	'code-mean': {
		right: async (page) => {
			await typeCode(page, 'def mean(xs):\n    return sum(xs) / len(xs)\n');
		},
		wrong: async (page) => {
			await typeCode(page, 'def mean(xs):\n    return sum(xs) / (len(xs) + 1)\n');
		}
	}
};

async function typeCode(page: Page, source: string): Promise<void> {
	const editor = page.locator('.cm-content');
	await editor.click();
	await page.keyboard.press('ControlOrMeta+a');
	await page.keyboard.insertText(source);
}

/** The words of the verdict that every task must show, by the task's checker. */
const sourceOf = (key: string) =>
	key.startsWith('choice') || key.startsWith('ordering') || key.startsWith('gaps')
		? 'key'
		: key.startsWith('code')
			? 'tests'
			: 'cas';

test('works through the course of twenty-one tasks in check mode, with the real verifier and runner', async ({
	page,
	context,
	baseURL
}) => {
	test.setTimeout(240_000);
	expect(m2Items).toHaveLength(21);

	// ---- The course and the person ----
	const { DATABASE_URL } = parseEnv(process.env, ['DATABASE_URL']);
	const person = await createAccount('member', { name: 'Mia Member', locale: 'en' });
	const handle = createDb(DATABASE_URL);
	let courseId: string;
	try {
		courseId = (await seedM2Course(handle.db, person.id)).course.id;
	} finally {
		await handle.close();
	}
	await context.setExtraHTTPHeaders({ 'x-forwarded-for': ownAddress() });
	await signInWithoutPage(page, baseURL!, person.email);

	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));

	// ---- A check over every task, and the first one ----
	// The study route starts nothing by itself any more: it sends a visit to the lesson path. The
	// owner of the course may still check all of its tasks at once, by the start action.
	await page.goto(`/courses/${courseId}/study`);
	await page.waitForURL(new RegExp(`/courses/${courseId}$`));
	await page.evaluate((id) => {
		const form = document.createElement('form');
		form.method = 'POST';
		form.action = `/courses/${id}/study?/start`;
		const kind = document.createElement('input');
		kind.type = 'hidden';
		kind.name = 'kind';
		kind.value = 'check';
		form.append(kind);
		document.body.append(form);
		form.submit();
	}, courseId);
	await page.waitForURL(/\?session=/);
	await expect(page.getByRole('heading', { level: 1, name: /Task 1|Aufgabe 1/ })).toBeVisible();

	// Before a verdict nothing of the key is on the page: no reference solution, no expected value.
	const before = await page.content();
	expect(before).not.toContain('Multiplication comes first');
	expect(before).not.toContain('Rational');
	expect(before).not.toContain('checker');

	// A check shows no topic and no help: the header says the mode in words.
	await expect(page.getByText(/ohne Hilfe|no help/i)).toBeVisible();

	// ---- The keyboard path, on the first task ----
	await setMath(page, 0, '7');
	await page.locator('math-field').first().focus();
	await page.keyboard.press('Enter');
	// Enter without a stated confidence is refused, and the focus goes to the confidence.
	await expect(page.getByText(/wie sicher du bist|how sure you are before/i)).toBeVisible();
	await expect(page.locator('input[type=radio]:focus')).toHaveCount(1);
	await page.keyboard.press('3');
	await expect(page.getByRole('radio', { checked: true })).toHaveCount(1);
	const clicked = Date.now();
	await page.keyboard.press('Enter');
	const strip = page.locator('section[data-outcome]');
	await expect(strip).toBeVisible();
	const elapsed = Date.now() - clicked;
	// The focus moved to the verdict, which says its outcome in words, and the source is named.
	await expect(page.locator('h2:focus')).toHaveText(/Richtig|Correct/);
	await expect(strip).toHaveAttribute('data-outcome', 'correct');
	await expect(strip).toHaveAttribute('data-source', 'cas');
	// A typical check, from the key press to the verdict on the screen, takes under two seconds.
	expect(elapsed, `check took ${elapsed} ms`).toBeLessThan(2000);
	// The reference solution is there after the verdict, collapsed.
	await expect(strip.getByText(/Musterlösung|Reference solution/)).toBeVisible();
	await expect(strip.getByText('Multiplication comes first')).toBeHidden();
	await strip.getByText(/Musterlösung|Reference solution/).click();
	await expect(strip.getByText('Multiplication comes first')).toBeVisible();
	await page.getByRole('button', { name: words.next }).click();

	// ---- The other tasks, one of each kind answered by its own input ----
	const wrongOnes = new Set(['steps-simplify', 'code-mean']);
	const skipped = 'ordering-sizes';
	const outcomes: Record<string, string> = {};
	for (const [index, item] of m2Items.entries()) {
		if (index === 0) continue;
		const heading = new RegExp(`(Task|Aufgabe) ${index + 1}$`);
		await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
		// On a phone from the 19th task on: the verdict is a sheet, and Escape lowers it.
		if (index === 18) await page.setViewportSize({ width: 360, height: 740 });

		const entry = entries[item.key];
		if (index === 1 && ownVerifier) {
			// ---- The slow path: the verifier is down, so the answer is queued and the check is waited for ----
			await entry.right(page);
			await page.getByRole('radio', { name: /Ziemlich sicher|Fairly sure/ }).check({ force: true });
			const down = ownVerifier;
			down.kill('SIGTERM');
			await new Promise((resolve) => down.once('exit', resolve));
			await page.getByRole('button', { name: words.submit }).click();
			// The answer stays on the screen, and the status says which check is running.
			await expect(page.getByRole('status').filter({ hasText: words.checking })).toBeVisible();
			await expect(page.locator('section[data-outcome]')).toHaveCount(0);
			// The verifier comes back; the queued check runs and the result arrives on the page.
			ownVerifier = await start('verifier', urls.verifier, verifierCommand, verifierEnv());
			const verdict = page.locator('section[data-outcome]');
			await expect(verdict).toBeVisible({ timeout: 40_000 });
			await expect(verdict).toHaveAttribute('data-outcome', 'correct');
			await expect(verdict).toHaveAttribute('data-source', 'cas');
			await page.getByRole('button', { name: words.next }).click();
			continue;
		}
		if (item.key === skipped) {
			await page.getByRole('button', { name: words.skip }).click();
		} else {
			await (wrongOnes.has(item.key) ? entry.wrong! : entry.right)(page);
			await page.getByRole('radio', { name: /Ziemlich sicher|Fairly sure/ }).check({ force: true });
			await page.getByRole('button', { name: words.submit }).click();
		}
		const verdict = page.locator('section[data-outcome]');
		await expect(verdict, item.key).toBeVisible({ timeout: 20_000 });
		outcomes[item.key] = (await verdict.getAttribute('data-outcome')) ?? '';

		if (item.key === skipped) {
			await expect(verdict).toHaveAttribute('data-source', 'key');
			await expect(page.locator('h2:focus')).toHaveText(/Übersprungen|Skipped/);
		} else if (wrongOnes.has(item.key)) {
			await expect(verdict, item.key).toHaveAttribute('data-outcome', 'incorrect');
			await expect(page.locator('h2:focus')).toHaveText(/Nicht richtig|Not correct/);
			if (item.key === 'steps-simplify') {
				// The first wrong step is marked in the learner's own lines.
				await expect(verdict.getByText(words.wrongLine).first()).toBeVisible();
			}
		} else {
			await expect(verdict, item.key).toHaveAttribute('data-outcome', 'correct');
		}
		await expect(verdict).toHaveAttribute('data-source', sourceOf(item.key));

		if (index === 19) {
			// Escape lowers the sheet to a bar; the bar brings it back with the focus on the verdict.
			await page.keyboard.press('Escape');
			await expect(verdict).toBeHidden();
			await page.getByRole('button', { name: /Urteil zeigen|Show verdict/ }).click();
			await expect(page.locator('h2:focus')).toBeVisible();
		}
		const last = index === m2Items.length - 1;
		await page.getByRole('button', { name: last ? words.finish : words.next }).click();
	}

	// ---- The end of the session: it hands over to the summary of the session ----
	await page.waitForURL(/\/study\/summary\?session=/);
	expect(errors).toEqual([]);

	// The same session opened again has nothing left to answer, and the task is not asked twice.
	await page.goto(
		`/courses/${courseId}/study?session=${new URL(page.url()).searchParams.get('session')}`
	);
	await page.waitForURL(/\/study\/summary\?session=/);
	expect(Object.values(outcomes).filter((outcome) => outcome === 'correct')).toHaveLength(16);
});
