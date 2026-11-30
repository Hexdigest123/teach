# Fixture course: measurements

Written by `bun run --filter @teach/ingest report`. Do not edit by hand.

Parser: PDFium through pypdfium2 (`pypdfium2-5.7.1+pdfium-7802`), `services/parser`.
Prompt: `ingest.transcribe-page` version 1.

## Share of pages that need manual correction (docs 12, "Parsing")

The lecture has 3 pages and every page carries formulas. A page needs correction when a
formula of the reference (the LaTeX source) is missing, changed or invented, or when the words
differ by more than 10 percent.

| Parse | Pages needing correction | Share | What it measures |
|---|---|---|---|
| Text layer of the PDF, no model | 3 of 3 | 100 percent | Why the vision model is used: formulas come out as plain text without LaTeX (`v ̸= 0`, `P DP −1`) |
| Vision path, stub model that returns the reference | 0 of 3 | 0 percent | The plumbing and the measure. **Not a measure of any model.** |
| Vision path, stub model with a wrong formula on page 3 | 1 of 3 | 33 percent | That the measure notices a wrong formula |
| Vision path, a real document model | OPEN | OPEN | Needs a provider key for the `vision` slot, which this environment does not have |

Pages that the text layer would have left readable on their own: 0 of 3.

## Skill graph against the hand-made graph (docs 12, "Skill extraction")

Against the stub model, which answers by keyword rules over this one course. It shows that
passes, consolidation, edges and checks are wired; it says nothing about a model.

| Measure | Stub |
|---|---|
| Reference skills found | 6 of 6 |
| Skills the draft invented | 0 |
| Edge precision (requires) | 100 percent |
| With a real model | OPEN |

## Open

- The share of pages needing correction on a real course and with a real document model.
- Skill extraction, task-to-skill mapping and misconception choice with a real model.
