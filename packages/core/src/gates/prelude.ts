import { templateLibrarySource } from './library';
import type { Distractor } from './types';

/** The entry point of the program that `buildProgram` returns. */
export const CASE_ENTRY = '__gate_case';
/** Runs the solver on the parameters of the lecturer's task and returns both answers. */
export const ORIGIN_ENTRY = '__gate_origin';

/**
 * The Python that runs a template in the runner. The generator, the solver and each distractor
 * are executed from their own source in a namespace of their own, so that several functions
 * named `solve` do not meet. One call takes a seed and returns one JSON text with the sampled
 * parameters, the correct answer and the answer of each distractor. The answers are turned
 * into MathJSON here, because the runner sends back data and the verifier reads MathJSON.
 *
 * Values: integers, floats, `Fraction`, sympy numbers and expressions, sympy matrices (a column
 * is a vector, anything else a matrix of rows), lists and sets (a collection), tuples (a
 * `List`), dicts with text keys, text and booleans.
 */
const prelude = String.raw`
import json
import math
import random
from fractions import Fraction

try:
    import sympy
except Exception:
    sympy = None

_SAFE = 2 ** 53


def _int(n):
    n = int(n)
    return n if abs(n) < _SAFE else {"num": str(n)}


_HEADS = {
    "Add": "Add", "Mul": "Multiply", "Pow": "Power", "sin": "Sin", "cos": "Cos", "tan": "Tan",
    "asin": "Arcsin", "acos": "Arccos", "atan": "Arctan", "sinh": "Sinh", "cosh": "Cosh",
    "tanh": "Tanh", "exp": "Exp", "log": "Ln", "Abs": "Abs", "floor": "Floor",
    "ceiling": "Ceil", "sign": "Sign", "conjugate": "Conjugate",
}


def _sym(x):
    if x.is_Integer:
        return _int(x)
    if x.is_Rational:
        return ["Rational", _int(x.p), _int(x.q)]
    if x.is_Float:
        return float(x)
    if x is sympy.pi:
        return "Pi"
    if x is sympy.E:
        return "ExponentialE"
    if x is sympy.I:
        return "ImaginaryUnit"
    if x.is_Symbol:
        return x.name
    if x.is_Pow and x.exp == sympy.Rational(1, 2):
        return ["Sqrt", _mj(x.base)]
    if x.is_Pow and x.exp == -1:
        return ["Divide", 1, _mj(x.base)]
    name = type(x).__name__
    head = _HEADS.get(name)
    if head is None:
        raise ValueError("cannot write " + name + " as MathJSON")
    return [head] + [_mj(a) for a in x.args]


def _matrix(m):
    rows, cols = m.shape
    if cols == 1:
        return ["List"] + [_mj(m[i, 0]) for i in range(rows)]
    return ["List"] + [["List"] + [_mj(m[i, j]) for j in range(cols)] for i in range(rows)]


def _mj(x):
    if x is None or isinstance(x, (bool, str)):
        return x
    if isinstance(x, int):
        return _int(x)
    if isinstance(x, float):
        if not math.isfinite(x):
            raise ValueError("a float is not finite")
        return x
    if isinstance(x, Fraction):
        return _int(x.numerator) if x.denominator == 1 else ["Rational", _int(x.numerator), _int(x.denominator)]
    if isinstance(x, tuple):
        return ["List"] + [_mj(a) for a in x]
    if isinstance(x, (list, set, frozenset)):
        items = [_mj(a) for a in x]
        if isinstance(x, (set, frozenset)):
            items.sort(key=lambda a: json.dumps(a, sort_keys=True))
        return items
    if isinstance(x, dict):
        out = {}
        for k, v in x.items():
            if not isinstance(k, str):
                raise ValueError("a dict key must be text")
            out[k] = _mj(v)
        return out
    if sympy is not None:
        if isinstance(x, sympy.MatrixBase):
            return _matrix(x)
        if isinstance(x, sympy.Basic):
            return _sym(x)
        if isinstance(x, sympy.Tuple):
            return ["List"] + [_mj(a) for a in x]
    raise ValueError("cannot write a " + type(x).__name__ + " as an answer")


def _namespace():
    ns = {"__name__": "template", "random": random, "math": math, "Fraction": Fraction}
    if sympy is not None:
        ns["sympy"] = sympy
        try:
            exec("from sympy import *", ns)
        except Exception:
            pass
    # The template helper library: its names are there without an import.
    exec(compile(LIBRARY, "template_lib", "exec"), ns)
    return ns


def _load(label, source, entry):
    ns = _namespace()
    exec(compile(source, label, "exec"), ns)
    fn = ns.get(entry)
    if not callable(fn):
        raise NameError(label + " does not define " + entry + "()")
    return fn


def _answer(value):
    if not isinstance(value, dict) or "answer" not in value:
        raise ValueError('solve() must return {"answer": ...}')
    return _mj(value["answer"])


def __gate_case(seed):
    generate = _load("generator", GENERATOR, "generate")
    solve = _load("solver", SOLVER, "solve")
    params = generate(random.Random(int(seed)))
    if not isinstance(params, dict):
        raise ValueError("generate() must return a dict of parameters")
    shown = _mj(params)
    answer = _answer(solve(params))
    out = []
    for item in DISTRACTORS:
        try:
            fn = _load("distractor " + item["misconception"], item["solver"], "solve")
            # Each distractor gets its own copy, so one cannot change what the next one reads.
            out.append({"misconception": item["misconception"], "answer": _answer(fn(_fresh(params)))})
        except Exception as error:
            out.append({"misconception": item["misconception"], "error": type(error).__name__ + ": " + str(error)[:300]})
    return json.dumps({"params": shown, "answer": answer, "distractors": out}, sort_keys=True)


def __gate_origin(seed):
    solve = _load("solver", SOLVER, "solve")
    origin = _load("origin", ORIGIN, "origin")
    given = origin()
    if not isinstance(given, dict) or "params" not in given or "answer" not in given:
        raise ValueError('origin() must return {"params": ..., "answer": ...}')
    params = given["params"]
    lecturer = _mj(given["answer"])
    shown = _mj(params)
    mine = _answer(solve(_fresh(params)))
    return json.dumps({"params": shown, "lecturer": lecturer, "solver": mine}, sort_keys=True)


def _fresh(params):
    import copy
    return copy.deepcopy(params)
`;

/** A Python string literal for any text: JSON strings are valid Python literals. */
function literal(text: string): string {
	return JSON.stringify(text)
		.split(String.fromCharCode(0x2028))
		.join('\\u2028')
		.split(String.fromCharCode(0x2029))
		.join('\\u2029');
}

export function buildProgram(parts: {
	generator: string;
	solver: string;
	distractors: readonly Distractor[];
	/** The source of `def origin()`, for the entry that G3 calls. */
	origin?: string;
}): string {
	const distractors = parts.distractors
		.map((d) => `{"misconception": ${literal(d.misconception)}, "solver": ${literal(d.solver)}}`)
		.join(', ');
	return [
		`GENERATOR = ${literal(parts.generator)}`,
		`SOLVER = ${literal(parts.solver)}`,
		`DISTRACTORS = [${distractors}]`,
		`ORIGIN = ${literal(parts.origin ?? '')}`,
		`LIBRARY = ${literal(templateLibrarySource)}`,
		prelude
	].join('\n');
}
