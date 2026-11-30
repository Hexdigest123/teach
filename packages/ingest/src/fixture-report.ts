import { writeFileSync } from 'node:fs';
import { createGateway } from '@teach/llm';
import { memoryStore } from '@teach/llm/testing';
import { ingestTranscribePage } from '@teach/prompts';
import { fakeEmbedder } from './embed';
import { evaluateGraph } from './evaluate';
import { draftGraph } from './graph/draft';
import { evaluateParse } from './parse/compare';
import { createPdfiumReader } from './parse/pdfium';
import { parsePdf } from './parse/pdf';
import { assessTextLayer, textLayerToMarkdown } from './parse/text-layer';
import { visionTranscriber } from './parse/vision';
import { segmentPages } from './segment/segment';
import { fixtureFiles, referenceGraph, referencePages, stubModelAdapter } from './testing';

/**
 * Measures the fixture course and writes `fixtures/linear-algebra/REPORT.md`. Run with
 * `bun run --filter @teach/ingest report`. The numbers that come from a model are measured
 * against the stub model and say so; the measurement with a real model is OPEN.
 */
export async function measure() {
	const lecture = fixtureFiles().find((file) => file.filename === 'lecture.pdf')!;
	const reader = await createPdfiumReader();
	const reference = referencePages();

	// 1. No model at all: the text layer of the PDF as it is.
	const raster = await reader.read(lecture.bytes);
	const layer = evaluateParse(
		raster.map((page) => textLayerToMarkdown(page.text)),
		reference
	);
	const needVision = raster.map((page) => assessTextLayer(page.text).needsVision);

	// 2. The vision path against the stub: once as the stub answers, once with a wrong formula on page 3.
	const stubbed = async (corruptPages: number[]) => {
		const store = memoryStore({ slots: { vision: {}, author: {}, embed: {} } });
		const gateway = createGateway({
			store,
			adapterFor: () => stubModelAdapter({ corruptPages })
		});
		const parsed = await parsePdf(lecture.bytes, {
			reader,
			transcriber: visionTranscriber(gateway, {}),
			language: 'en',
			storeImage: (n) => Promise.resolve(`pages/${n}.png`)
		});
		return evaluateParse(
			parsed.pages.map((page) => page.markdown),
			reference
		);
	};
	const stubClean = await stubbed([]);
	const stubWrong = await stubbed([3]);

	// 3. The graph the stub drafts, against the hand-made graph.
	const store = memoryStore({ slots: { author: {}, embed: {} } });
	const gateway = createGateway({ store, adapterFor: () => stubModelAdapter() });
	const text = (name: string) =>
		new TextDecoder().decode(fixtureFiles().find((file) => file.filename === name)!.bytes);
	let n = 0;
	const chunks = (
		[
			['lecture', reference.join('\n\n')],
			['sheet', text('sheet.md')],
			['solutions', text('solutions.md')]
		] as const
	).flatMap(([documentId, markdown]) =>
		segmentPages([{ number: 1, markdown }]).map((chunk) => ({
			id: `${documentId}-${chunk.ordinal}`,
			documentId,
			ordinal: chunk.ordinal,
			kind: chunk.kind,
			contentMd: chunk.contentMd
		}))
	);
	const draft = await draftGraph({
		gateway,
		embed: fakeEmbedder,
		context: {},
		chunks,
		newId: () => `s${(n += 1)}`
	});
	const graph = evaluateGraph(
		{ skills: draft.graph.skills, edges: draft.graph.edges },
		referenceGraph()
	);
	return { layer, needVision, stubClean, stubWrong, graph, reader: reader.version };
}

const percent = (share: number) => `${Math.round(share * 100)} percent`;

export async function report(): Promise<string> {
	const m = await measure();
	return `# Fixture course: measurements

Written by \`bun run --filter @teach/ingest report\`. Do not edit by hand.

Parser: PDFium through pypdfium2 (\`${m.reader}\`), \`services/parser\`.
Prompt: \`${ingestTranscribePage.id}\` version ${ingestTranscribePage.version}.

## Share of pages that need manual correction (docs 12, "Parsing")

The lecture has ${m.layer.pages} pages and every page carries formulas. A page needs correction when a
formula of the reference (the LaTeX source) is missing, changed or invented, or when the words
differ by more than 10 percent.

| Parse | Pages needing correction | Share | What it measures |
|---|---|---|---|
| Text layer of the PDF, no model | ${m.layer.needingCorrection} of ${m.layer.pages} | ${percent(m.layer.share)} | Why the vision model is used: formulas come out as plain text without LaTeX (\`v ̸= 0\`, \`P DP −1\`) |
| Vision path, stub model that returns the reference | ${m.stubClean.needingCorrection} of ${m.stubClean.pages} | ${percent(m.stubClean.share)} | The plumbing and the measure. **Not a measure of any model.** |
| Vision path, stub model with a wrong formula on page 3 | ${m.stubWrong.needingCorrection} of ${m.stubWrong.pages} | ${percent(m.stubWrong.share)} | That the measure notices a wrong formula |
| Vision path, a real document model | OPEN | OPEN | Needs a provider key for the \`vision\` slot, which this environment does not have |

Pages that the text layer would have left readable on their own: ${m.needVision.filter((needs) => !needs).length} of ${m.needVision.length}.

## Skill graph against the hand-made graph (docs 12, "Skill extraction")

Against the stub model, which answers by keyword rules over this one course. It shows that
passes, consolidation, edges and checks are wired; it says nothing about a model.

| Measure | Stub |
|---|---|
| Reference skills found | ${m.graph.found} of ${m.graph.referenceSkills} |
| Skills the draft invented | ${m.graph.invented} |
| Edge precision (requires) | ${m.graph.edgePrecision === null ? 'none' : percent(m.graph.edgePrecision)} |
| With a real model | OPEN |

## Open

- The share of pages needing correction on a real course and with a real document model.
- Skill extraction, task-to-skill mapping and misconception choice with a real model.
`;
}

if (import.meta.main) {
	const out = new URL('../fixtures/linear-algebra/REPORT.md', import.meta.url);
	writeFileSync(out, await report());
	console.log(`Wrote ${out.pathname}`);
}
