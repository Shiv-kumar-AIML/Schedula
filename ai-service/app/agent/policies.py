"""Action levels (blueprint §7.1). Every tool declares one; the agent loop enforces it.

  READ (0)      answer from authorized data — runs freely
  DRAFT (1)     prepare something without changing anything — runs freely
  CHANGE (2)    reversible change (create a meeting/task, send an invite) — needs approval
  SENSITIVE (3) high-impact (cancel important meetings, change access) — stronger approval

The approval flow (approval_requests, bound to the exact operation) is not built yet, so
for now a tool at CHANGE or above is refused by the loop rather than run unapproved.
"""

from enum import IntEnum


class ActionLevel(IntEnum):
    READ = 0
    DRAFT = 1
    CHANGE = 2
    SENSITIVE = 3


def requires_approval(level: ActionLevel) -> bool:
    return level >= ActionLevel.CHANGE


def runs_in_parallel(level: ActionLevel) -> bool:
    """Reads and drafts in one model message run together; anything that changes state runs
    alone, in the model's order."""
    return level <= ActionLevel.DRAFT


APPROVAL_NOT_AVAILABLE = (
    "This action changes data and needs the user's approval, which is not available yet. "
    "Do not claim it was done. Tell the user what you would do and that they can do it from the app."
)
