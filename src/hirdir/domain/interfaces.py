"""The one rule for comparing the names of interfaces (P-331, P-351).

`Gi0/0/1` and `GigabitEthernet 0/0/1` are one port. hirdir, vakr and sunstone compare the
names of interfaces in one form, by one table of short forms. `interface_names.json`
beside this module is a copy of that table, word for word, with the test vectors that
every project holds its code to: `contract/interface-names.json` of netops-contract.
"""

import json
import re
from pathlib import Path

# The forms the table marks as proposed. They wait until the walk of a real device has
# shown them, and a name that has one is compared as it is.
PROPOSED = frozenset(
    {"et", "portchannel", "fortygige", "twentyfivegigabitethernet", "hundredgigabitethernet"}
)


def _types() -> dict[str, str]:
    """Return each short form of a type, with the type written out in full."""
    table = json.loads(Path(__file__).with_name("interface_names.json").read_text("utf-8"))
    return {
        form: one["canonical"]
        for one in table["types"]
        for form in (*one["short"], *one["aliases"])
        if form not in PROPOSED
    }


TYPES = _types()


def key(name: str) -> str:
    """Return the name of an interface in the form it is compared in: with no white space,
    in lower case, and its type written out in full where the table has the short form.

    A type the table does not hold stays as it is: a prefix is never guessed.
    """
    plain = "".join(name.split()).lower()
    return re.sub(r"^[^0-9]+", lambda kind: TYPES.get(kind[0], kind[0]), plain)
