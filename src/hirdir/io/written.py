"""A number as a person writes it, in a request and on the command line (P-407)."""

from typing import Annotated, Any, LiteralString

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


# Marks a decimal that a person may give as text.
WRITTEN = _refusing("decimal_parsing", "a number")
# Marks a whole number whose `Query` holds its limits. It stands after the `Query`: before
# it, pydantic applies the limits to null too and leaves them out of the contract.
WRITTEN_WHOLE = _refusing("int_parsing", "a whole number")
# A whole number that a person may give as text, and one that may be left out or cleared.
WholeNumber = Annotated[int, WRITTEN_WHOLE]
WholeNumberOrNone = Annotated[int | None, WRITTEN_WHOLE]
