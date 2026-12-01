// Generated from services/runner/template_lib/template_lib.py by `bun run --filter @teach/core sync-library`. Do not edit.

/** The template helper library, as the source text that the program of a template starts with. */
export const templateLibrarySource = `"""The template helper library. Generators, solvers and distractors can use these names
without importing anything: the program that runs a template (packages/core/src/gates/prelude.ts)
puts them into the namespace of each part.

The source of truth is this file. \`packages/core/src/gates/library.ts\` holds a copy as a string
(the gates are pure TypeScript and cannot read files); \`bun run --filter @teach/core sync-library\`
rewrites the copy and a test fails while the two differ.

Everything here is deterministic for a given \`rng\` (a \`random.Random\`), uses exact integer or
rational arithmetic, and stays in the standard library and sympy.
"""

import random as _random
from fractions import Fraction as _Fraction

import sympy as _sp


def pick_distinct(rng, count, low, high, *, nonzero=False):
    """\`count\` different integers from low..high (both included)."""
    pool = [n for n in range(low, high + 1) if not (nonzero and n == 0)]
    if count > len(pool):
        raise ValueError("pick_distinct: the range is too small")
    return rng.sample(pool, count)


def nonzero_int(rng, low, high):
    """One integer from low..high that is not zero."""
    return pick_distinct(rng, 1, low, high, nonzero=True)[0]


def random_matrix(rng, rows, cols, low=-5, high=5):
    """A sympy matrix with integer entries from low..high."""
    return _sp.Matrix(rows, cols, lambda i, j: rng.randint(low, high))


def random_unimodular(rng, n, steps=4, size=2):
    """An integer matrix of determinant 1 or -1, so that its inverse is an integer matrix too.
    It is built from row operations with factors in -size..size and a row swap."""
    m = _sp.eye(n)
    for _ in range(steps):
        i, j = rng.sample(range(n), 2)
        factor = rng.choice([k for k in range(-size, size + 1) if k != 0])
        m[i, :] = m[i, :] + factor * m[j, :]
    if rng.random() < 0.5 and n > 1:
        m.row_swap(0, 1)
    return m


def matrix_with_eigenvalues(rng, values, steps=4, dense=True):
    """An integer matrix P*D*P^-1 whose eigenvalues are \`values\` (a list of integers). With
    \`dense\` (the default) every entry off the diagonal is not zero, so that the matrix is not
    triangular and its diagonal is not the list of its eigenvalues; if no such matrix turns up in
    40 draws, the last one is returned."""
    n = len(values)
    d = _sp.diag(*values)
    a = d
    for _ in range(40):
        p = random_unimodular(rng, n, steps)
        a = p * d * p.inv()
        if not dense or all(a[i, j] != 0 for i in range(n) for j in range(n) if i != j):
            return a
    return a


def random_fraction(rng, low=-9, high=9, denominators=(2, 3, 4, 5, 6)):
    """A fraction p/q in lowest terms that is not an integer."""
    while True:
        q = rng.choice(denominators)
        p = rng.randint(low * q, high * q)
        value = _Fraction(p, q)
        if value.denominator != 1:
            return value


def shuffled(rng, items):
    """A shuffled copy; the argument is not changed."""
    copy = list(items)
    rng.shuffle(copy)
    return copy


def poly_from_roots(variable, roots):
    """The expanded monic polynomial with the given roots, as a sympy expression."""
    x = _sp.Symbol(variable) if isinstance(variable, str) else variable
    return _sp.expand(_sp.prod([x - r for r in roots]))


def choice_options(rng, correct, wrong, count=4, prefix=""):
    """Options for a choice item. \`correct\` is a list of texts that are right, \`wrong\` a list of
    texts that are not; a single text is taken as a list of one. Returns (options, correct_ids):
    options is a shuffled list of {"id", "text_md"} and correct_ids the ids of the right ones, in
    the order of the list."""
    # A text passed alone would otherwise be split into its characters, one option each.
    if isinstance(correct, str):
        correct = [correct]
    if isinstance(wrong, str):
        wrong = [wrong]
    if len(correct) + min(len(wrong), count - len(correct)) < 2:
        raise ValueError("choice_options: at least two options are needed")
    texts = list(correct) + rng.sample(list(wrong), min(len(wrong), max(0, count - len(correct))))
    mixed = shuffled(rng, texts)
    options = [{"id": prefix + chr(ord("a") + i), "text_md": t} for i, t in enumerate(mixed)]
    ids = [o["id"] for o in options if o["text_md"] in set(correct)]
    return options, ids


def matrix_text(m):
    """A matrix as LaTeX for a prompt: \\\\begin{pmatrix} ... \\\\end{pmatrix}."""
    rows = [" & ".join(str(m[i, j]) for j in range(m.shape[1])) for i in range(m.shape[0])]
    return "\\\\begin{pmatrix} " + " \\\\\\\\ ".join(rows) + " \\\\end{pmatrix}"


def make_rng(seed):
    """A \`random.Random\` for the seed, for code that wants its own stream."""
    return _random.Random(int(seed))
`;
