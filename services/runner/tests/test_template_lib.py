"""The template helper library: determinism, exact arithmetic, the shape of its results."""

import random
import sys
from pathlib import Path

import pytest
import sympy

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "template_lib"))
import template_lib as lib  # noqa: E402


def test_pick_distinct_gives_distinct_values_in_range_and_is_seeded():
    a = lib.pick_distinct(random.Random(3), 4, -3, 3, nonzero=True)
    assert len(set(a)) == 4 and 0 not in a and all(-3 <= n <= 3 for n in a)
    assert a == lib.pick_distinct(random.Random(3), 4, -3, 3, nonzero=True)
    with pytest.raises(ValueError):
        lib.pick_distinct(random.Random(1), 8, 1, 5)


@pytest.mark.parametrize("seed", range(25))
def test_unimodular_has_unit_determinant_and_integer_inverse(seed):
    m = lib.random_unimodular(random.Random(seed), 3)
    assert abs(m.det()) == 1
    assert all(entry.is_Integer for entry in m.inv())


@pytest.mark.parametrize("seed", range(25))
def test_matrix_with_eigenvalues_has_them(seed):
    values = lib.pick_distinct(random.Random(seed), 2, -4, 5)
    m = lib.matrix_with_eigenvalues(random.Random(seed), values)
    assert set(m.eigenvals().keys()) == set(values)
    assert all(entry.is_Integer for entry in m)


def test_random_fraction_is_never_an_integer():
    rng = random.Random(5)
    assert all(lib.random_fraction(rng).denominator != 1 for _ in range(50))


def test_choice_options_mark_the_right_ones_and_do_not_change_the_input():
    wrong = ["w1", "w2", "w3", "w4"]
    options, ids = lib.choice_options(random.Random(2), ["right"], wrong)
    assert len(options) == 4 and len(ids) == 1
    assert next(o for o in options if o["id"] == ids[0])["text_md"] == "right"
    assert wrong == ["w1", "w2", "w3", "w4"]
    with pytest.raises(ValueError):
        lib.choice_options(random.Random(2), ["right"], [])


def test_choice_options_take_a_single_text_as_one_option():
    options, ids = lib.choice_options(random.Random(2), "the right one", ["w1", "w2", "w3"], 4)
    assert sorted(o["text_md"] for o in options) == ["the right one", "w1", "w2", "w3"]
    assert [o["text_md"] for o in options if o["id"] in ids] == ["the right one"]
    options, ids = lib.choice_options(random.Random(2), ["yes"], "no", 2)
    assert sorted(o["text_md"] for o in options) == ["no", "yes"]


def test_poly_and_matrix_text():
    x = sympy.Symbol("x")
    assert lib.poly_from_roots("x", [1, 2]) == x**2 - 3 * x + 2
    assert lib.matrix_text(sympy.Matrix([[1, 2], [3, 4]])) == (
        "\\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}"
    )


@pytest.mark.parametrize("seed", range(25))
def test_matrix_with_eigenvalues_is_dense_by_default(seed):
    m = lib.matrix_with_eigenvalues(random.Random(seed), [2, 5])
    assert m[0, 1] != 0 and m[1, 0] != 0
    assert lib.matrix_with_eigenvalues(random.Random(seed), [2, 5]) == m
