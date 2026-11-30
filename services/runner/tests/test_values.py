import json
import math
from fractions import Fraction

import pytest

from runner import harness


@pytest.mark.parametrize(
    "value",
    [None, True, False, "text", "", 0, -7, 10**40, 1.5, [1, [2, 3]], (1, "a"), {"a": 1, 2: [3]}, b"\x00\xff"],
)
def test_round_trip(value):
    encoded = harness.encode(value)
    back = harness.decode(json.loads(json.dumps(encoded)))
    assert back == value
    assert type(back) is type(value)


def test_big_integers_survive_exactly():
    assert harness.encode(2**200) == {"int": str(2**200)}


def test_float_special_values_are_text():
    assert harness.encode(math.inf) == {"float": "inf"}
    assert harness.encode(float("nan")) == {"float": "nan"}
    assert harness.encode(-0.0) == {"float": "-0.0"}
    assert harness.decode({"float": "-inf"}) == -math.inf


def test_bool_is_not_an_int():
    assert harness.encode(True) is True
    assert harness.encode(1) == {"int": "1"}


def test_sets_are_sorted_so_the_output_is_stable():
    assert harness.encode({3, 1, 2}) == harness.encode({2, 3, 1})


def test_unknown_objects_become_a_bounded_repr():
    node = harness.encode(Fraction(1, 3))
    assert node == {"object": {"type": "Fraction", "repr": "Fraction(1, 3)"}}
    assert len(harness.encode(type("X", (), {"__repr__": lambda self: "a" * 10_000})())["object"]["repr"]) < 2100


def test_a_hostile_repr_does_not_break_encoding():
    class Bad:
        def __repr__(self):
            raise RuntimeError("no")

    assert harness.encode(Bad())["object"]["repr"] == "<repr failed>"


def test_deep_nesting_is_refused():
    deep: list = []
    for _ in range(100):
        deep = [deep]
    with pytest.raises(harness.ValueError_):
        harness.encode(deep)


@pytest.mark.parametrize(
    "bad",
    [{"int": 5}, {"nope": 1}, {"int": "1", "x": 2}, [1], 3, {"bytes": "***"}],
)
def test_decode_rejects_anything_untagged(bad):
    with pytest.raises((harness.ValueError_, ValueError)):
        harness.decode(bad)


def test_numpy_values_become_plain_lists():
    np = pytest.importorskip("numpy")
    assert harness.encode(np.array([1, 2])) == {"list": [{"int": "1"}, {"int": "2"}]}
    assert harness.encode(np.float64(2.5)) == {"float": "2.5"}
