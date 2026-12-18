"""The reply gate — checks a final reply in code before it reaches the user.

Measured on the live stack (2026-11-20, the owner's "add busy meeting with <person> … leave
<person>, just add it" conversation), the model sometimes:
  * PROMISED without acting — "I'll add a busy block for you at 5 pm" — with add_to_calendar
    offered and never called, so nothing was proposed and the user waited for nothing;
  * QUOTED a tool's internal note to the user — "Not in this workspace: <person>. Say so once,
    briefly, and never look them up again…".
Prompt rules alone didn't stop either, so the loop checks the reply here.

The bounds (each deliberate):
  * Once per turn (the caller keeps `gate_used`), so it can never loop.
  * PROMISE only fires when a tool that does the promised thing was offered this turn and no
    such tool ran. A reply that asks ONE question instead is left alone.
  * The draft is discarded (the stream gets a reset) and never saved.
"""

from __future__ import annotations

import re

# "I'll add / I will block / Let me set up / I'm going to schedule …" — a promise to act now.
_PROMISE = re.compile(
    r"\b(i(?:'|’)?ll|i will|let me|i am going to|i(?:'|’)m going to|i shall)\s+(?:now\s+|go ahead and\s+)?"
    r"(add|block|put|set up|schedule|create|book)\b",
    re.IGNORECASE,
)

# Saying it's DONE: "I've added …", "is now on your calendar", "has been added", "is set for …".
_DONE_CLAIM = re.compile(
    r"\b(?:i(?:'|’)?ve|i have)\s+(?:added|set up|scheduled|blocked|booked|created|put)\b"
    r"|\b(?:now|is|are)\s+(?:on|in)\s+your calendar\b"
    r"|\b(?:has|have) been (?:added|scheduled|booked|created|saved)\b"
    r"|\badded to your calendar\b"
    r"|\bi (?:just |have just )?(?:added|blocked|scheduled|booked|created)\b"
    r"|\byour calendar now (?:shows|has)\b"
    r"|\bis (?:now )?set for\b",
    re.IGNORECASE,
)

# Tools that carry out the promise above (proposals for the user's OK count: that IS acting).
ACTION_TOOLS = {"add_to_calendar"}

# Distinctive phrases from notes meant for the model only (tools/base.py, agent/policies.py).
_INTERNAL_PHRASES = [
    "say so once",
    "never look them up again",
    "you already looked this up in this turn",
    "never say it is added or done",
    "a confirmation card with exactly this is now shown",
    # Talking about the user in the third person = thinking out loud, not a reply.
    "the user's request",
    "the user’s request",
    "the user asked",
    "the user wants",
]

PROMISE_NUDGE = (
    "(Note from Skedula, not the user — don't mention it.) Your reply says you will do something, but you "
    "didn't call the tool that does it, so nothing has happened. Call add_to_calendar now with what you "
    "know. Only if a required value (a time or a day) is truly missing, ask ONE short question instead."
)
DONE_NUDGE = (
    "(Note from Skedula, not the user — don't mention it.) Your reply says it is already added/on the "
    "calendar, but it is NOT saved: it is waiting for the user to press Confirm on the card. Write the reply "
    "again in one or two sentences: what is ready and when, and that they press Confirm to save it."
)
LEAK_NUDGE = (
    "(Note from Skedula, not the user — don't mention it.) Your reply copied an internal note meant only for "
    "you. Write the reply again for the user, in your own words, and do what the note says."
)


def check_reply(content: str | None, offered: set[str], called: set[str]) -> str | None:
    """A nudge for one more round, or None when the reply can go out as it is."""
    text = content or ""
    lowered = text.lower()
    if any(p in lowered for p in _INTERNAL_PHRASES):
        return LEAK_NUDGE
    acted = bool(called & ACTION_TOOLS)
    if not acted and (offered & ACTION_TOOLS) and (_PROMISE.search(text) or _DONE_CLAIM.search(text)):
        # Promised it, or even claimed it's done, but nothing was proposed: make it act.
        return PROMISE_NUDGE
    if acted and _DONE_CLAIM.search(text):
        # A proposal is waiting for Confirm: "added" would be untrue.
        return DONE_NUDGE
    return None
