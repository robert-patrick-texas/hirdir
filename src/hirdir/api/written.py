"""A number as a person writes it, in a request and on the command line (P-407)."""

from typing import Any, LiteralString

from pydantic import BeforeValidator
from pydantic_core import PydanticCustomError

from hirdir.domain import records


def _refusing(kind: LiteralString, says: LiteralString) -> BeforeValidator:
    """Refuse text that is written as no number is, by the rule of a file and a setting."""

    def read(value: Any) -> Any:
        if isinstance(value, str):
            try:
                return records.number_text(value)
            except ValueError:
                raise PydanticCustomError(kind, says) from None
        return value

    return BeforeValidator(read)


# Mark a number that a person may give as text: a decimal, and a whole number.
WRITTEN = _refusing("decimal_parsing", "a number")
WRITTEN_WHOLE = _refusing("int_parsing", "a whole number")
