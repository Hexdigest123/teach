# verifier

The trusted checker library of the teach app: an HTTP service that takes an answer and a checker
specification and returns a verdict. It runs no code from templates or learners. The runner is a
separate service.

```
bun run verifier:dev      # http://localhost:8100, or the `verifier` service of compose.yaml
bun run verifier:test     # pytest, the TypeScript unit tests and the integration test
```

Environment: `VERIFIER_HOST` (127.0.0.1), `VERIFIER_PORT` (8100), `VERIFIER_WORKERS` (4),
`VERIFIER_MEMORY_MB` (2048 per worker), `VERIFIER_MAX_TIMEOUT_MS` (10000), `VERIFIER_LOG_LEVEL`.
Python and every dependency are pinned in `pyproject.toml` and `uv.lock`.

## Interface

`POST /check`

```json
{
	"checker_spec": { "primitive": "expression", "expected": ["Add", "x", 1] },
	"answer": ["Add", 1, "x"],
	"timeout_ms": 1500
}
```

Answer: 200 with

```json
{
	"verdict": "correct",
	"score": 1.0,
	"reason": null,
	"message": null,
	"details": { "method": "symbolic" },
	"primitive": "expression",
	"source": "cas",
	"engine": "teach-verifier/0.1.0 sympy/1.14.0",
	"elapsed_ms": 4.1
}
```

- `verdict` is `correct`, `incorrect` or `inconclusive`. An inconclusive result is never a pass.
  `reason` says why: `undecided`, `invalid_answer` (the message is meant for the learner),
  `timeout`, `busy`, `resource_limit`, `internal_error`. For an incorrect answer it can say what is
  wrong: `form` (right value, wrong form), `shape`, `size`, `out_of_range`, `unexpected_symbol`.
- `source` is `cas` (sympy and numpy), `key` (`choice`, `ordering`, `gaps`) or `tests` (`code_io`).
- `score` is 1 or 0, or between for partial credit (`partial: "proportional"`).
- 422 `{ "error": { "code": "invalid_spec" | "invalid_request", "message": ... } }` for a wrong
  specification, 413 for a body over 256 KB.

`GET /health`, `GET /primitives` (name and verdict source of every primitive).

## Primitives

`number`, `probability`, `expression`, `function`, `number_set`, `expression_set`
(`set_equal` with `element`), `interval`, `matrix`, `span`, `basis`, `eigenpairs`,
`factorisation`, `property`, `distribution`, `gradient`, `steps`, `choice`, `ordering`, `gaps`,
`code_io`. The options of each are the zod schemas in `packages/verify/src/specs.ts`; the learner's
answer shapes are in `packages/verify/src/answers.ts`.

## MathJSON

Answers and expected values are MathJSON, read by `src/verifier/mathjson.py`: numbers, symbols and
`["Operator", ...]` applications from a fixed list of operators. Anything else is rejected with a
message. `Log` with one argument is base 10, `Ln` natural. Vectors and matrices are `["List", ...]`
(rows as `["List", ...]`); a bare array whose first entry is a string reads as an operator, so
symbolic entries need the `List` head (`mj.vector`, `mj.matrix` in `@teach/verify`).

## Time limits

Every check runs in a worker process that has imported sympy already. A check gets `timeout_ms`
(default 1500 ms, at most `VERIFIER_MAX_TIMEOUT_MS`). A step that takes too long is interrupted
inside the worker, and a worker that does not answer in time is killed and replaced. Both give
`inconclusive` with reason `timeout`.
