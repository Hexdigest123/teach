"""Errors that carry a message meant for a person."""

from __future__ import annotations


class AnswerError(Exception):
    """The answer cannot be read. The message is shown to the learner."""

    def __init__(self, message: str, path: tuple[object, ...] = ()) -> None:
        super().__init__(message)
        self.message = message
        self.path = path


class ConversionError(AnswerError):
    """A MathJSON tree contains something the converter does not accept."""


class SpecError(Exception):
    """The checker specification is wrong. This is an authoring error, never the learner's."""

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


class SoftTimeout(BaseException):
    """Raised inside a worker when a step has used up its share of the time budget.

    It derives from BaseException so that broad ``except Exception`` clauses inside
    sympy do not swallow it.
    """
