"""The reply gate — checks a final reply in code before it reaches the user.

Measured on the live stack (2026-11-20, the owner's "add busy meeting with <person> … leave
<person>, just add it" conversation), the model sometimes:
  * PROMISED without acting — "I'll add a busy block for you at 5 pm" — with add_to_calendar
    offered and never called, so nothing was proposed and the user waited for nothing;
  * QUOTED a tool's internal note to the user — "Not in this workspace: <person>. Say so once,
    briefly, and never look them up again…".
Prompt rules alone didn't stop either, so the loop checks the reply here.

The bounds (each deliberate):
  * Once per turn (the caller keeps `gate_used`), so it can never loop. A second draft that still
    fails is replaced by a reply written in code (honest_replacement), never sent as it is.
  * PROMISE only fires when a tool that does the promised thing was offered this turn and no
    such tool ran. A reply that asks ONE question instead is left alone.
  * The draft is discarded (the stream gets a reset) and never saved.
"""

from __future__ import annotations

import re

from app.tools.registry import ALL_TOOLS

# "I'll add / I will block / Let me set up / I'm going to schedule …" — a promise to act now.
_PROMISE = re.compile(
    r"\b(i(?:'|’)?ll|i will|let me|i am going to|i(?:'|’)m going to|i shall)\s+(?:now\s+|go ahead and\s+)?"
    r"(add|block|put|set up|schedule|create|book|invite|send|update|change|make|rename|move|call|ring|"
    r"start(?! (?:by|with)\b)|assign|give)\b",
    re.IGNORECASE,
)

# Saying it's DONE: "I've added …", "is now on your calendar", "has been added", "is set for …".
_DONE_CLAIM = re.compile(
    r"\b(?:i(?:'|’)?ve|i have)\s+"
    r"(?:added|set up|scheduled|blocked|booked|created|put|sent|invited|updated|changed|made)\b"
    r"|\b(?:now|is|are)\s+(?:on|in)\s+your calendar\b"
    r"|\b(?:has|have) been (?:added|scheduled|booked|created|saved|sent|invited|updated|changed)\b"
    r"|\badded to your calendar\b"
    r"|\bi (?:just |have just )?(?:added|blocked|scheduled|booked|created)\b"
    r"|\byour calendar now (?:shows|has)\b"
    r"|\bis (?:now )?set for\b"
    # A call only rings after Confirm.
    r"|\bi(?:(?:'|’)?ve| have)? (?:just )?(?:started|called|rung) (?:a|an|the|your|them|everyone|him|her)\b"
    r"|\bi(?:(?:'|’)?m| am) (?:now )?(?:calling|ringing)\b"
    r"|\b(?:is|are) (?:now )?ringing\b|\bthe call (?:has started|is live|is on)\b"
    # Handing over something that only exists after Confirm: "here's the link".
    r"|\bhere(?:'|’)?s (?:the|your) (?:new )?(?:company )?(?:join(?:ing)? )?link\b"
    r"|\bhere is (?:the|your) (?:new )?(?:company )?(?:join(?:ing)? )?link\b"
    # Hinglish: "add kar diya", "book kr di", "calendar mein daal diya".
    r"|\b(?:add|book|schedule|block|set|daal|dal|laga|call|start|assign)\s+(?:kar|kr)?\s*(?:diya|di|diye|dia)\b",
    re.IGNORECASE,
)

# Tools that carry out the promise above (proposals for the user's OK count: that IS acting):
# every tool that proposes a change for approval.
ACTION_TOOLS = {tool.name for tool in ALL_TOOLS if tool.approval_action}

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
    "didn't call the tool that does it, so nothing has happened. Call that tool now with what you know. "
    "Only if a required value (a time, a day, an email) is truly missing, ask ONE short question instead."
)
DONE_NUDGE = (
    "(Note from Skedula, not the user — don't mention it.) Your reply says it is already done, but it is "
    "NOT: it is waiting for the user to press Confirm on the card. Write the reply again in one or two "
    "sentences: what is ready, and that they press Confirm to do it."
)
LEAK_NUDGE = (
    "(Note from Skedula, not the user — don't mention it.) Your reply copied an internal note meant only for "
    "you. Write the reply again for the user, in your own words, and do what the note says."
)


FALSE_DONE_NUDGE = (
    "(Note from Skedula, not the user — don't mention it.) Your reply says something was added or saved, "
    "but nothing was proposed or saved in this conversation turn. Write the reply again without claiming "
    "that: say what you can do, or ask ONE short question for what is missing."
)

# When the second draft is still untrue, it is replaced by one of these — written in code, so it
# can't claim anything that didn't happen.
NOTHING_ADDED_REPLY = (
    "Nothing has been changed yet. Tell me what you'd like, and I'll set it up for you to confirm."
)


def times_reply(times: list[str]) -> str:
    """Times that were really found, when the model couldn't put the answer together."""
    lines = "\n".join(f"- {t}" for t in times[:3])
    return f"These times work for everyone:\n{lines}\n\nWhich one should I get ready for you?"


GENERIC_REPLY = "Sorry, I couldn't put that answer together. Could you ask me again?"


# "Which one works? I'll set it up." — a promise that waits for the user's choice isn't an empty one.
_WAITS_FOR_CHOICE = re.compile(
    r"\b(which|pick|choose|let me know|tell me|once you|if (?:you|that|one|any)|kaun ?sa|bata\w*)\b",
    re.IGNORECASE,
)

# Offering to do something: "I can create…", "would you like me to add…", "shall I make…".
_OFFER = re.compile(
    r"\b(i can|i could|would you like me to|shall i|want me to|should i|i(?:'|’)?ll)\b[^.?!]{0,60}?"
    r"\b(create|add|make|set up|change|invite|send)\b",
    re.IGNORECASE,
)

ROLE_NUDGE = (
    "(Note from Skedula, not the user — don't mention it.) Your reply offers to do something this user's "
    "role can't — that's HR's or their manager's work, and you have no tool for it here. Write the reply "
    "again: say in one sentence that their HR or manager does it, and offer what you can do instead."
)
ROLE_REPLY = (
    "That's done by your HR or your manager, so I can't do it for you. I can help with your own work — "
    "chat, meetings, your tasks and calendar."
)


def role_terms(jobs: set[str]) -> set[str]:
    """The thing each withheld job is about, as a word to look for in a reply: "creating teams" →
    "team", "adding employees" → "employee", "making company join links" → "link"."""
    return {job.split()[-1].lower().rstrip("s") for job in jobs if job}


def check_reply(
    content: str | None,
    offered: set[str],
    proposed: set[str],
    withheld_terms: set[str] | None = None,
    offering_times: bool = False,
) -> str | None:
    """A nudge for one more round, or None when the reply can go out as it is.

    `proposed` holds the action tools that actually created a proposal this turn — a call that
    failed (bad arguments, no time given, API error) doesn't count as acting.
    `offering_times`: times were found this turn for the user to choose from, so "pick one and I'll
    set it up" is the right answer, not an empty promise.
    The done-claim check runs whether or not an action tool was offered: a follow-up like "haan
    kar do" may not match any planner keyword, and "added" is untrue either way.
    """
    text = content or ""
    lowered = text.lower()
    if any(p in lowered for p in _INTERNAL_PHRASES):
        return LEAK_NUDGE
    acted = bool(proposed & ACTION_TOOLS)
    can_act = bool(offered & ACTION_TOOLS)
    # The message was about work this user's role doesn't do (D38): offering it would be untrue.
    if withheld_terms and not acted:
        offer = _OFFER.search(text)
        # Only an offer of THAT work ("…create a new team"), not of work they may do ("add a busy block").
        if offer and any(re.search(rf"\b{re.escape(t)}s?\b", lowered) for t in withheld_terms):
            return ROLE_NUDGE
    if acted:
        # A proposal is waiting for Confirm: "added" would be untrue.
        return DONE_NUDGE if _DONE_CLAIM.search(text) else None
    if _DONE_CLAIM.search(text):
        return PROMISE_NUDGE if can_act else FALSE_DONE_NUDGE
    if can_act and _PROMISE.search(text) and not (offering_times and _WAITS_FOR_CHOICE.search(text)):
        # Promised it, but nothing was proposed: make it act.
        return PROMISE_NUDGE
    return None


def strip_internal(text: str) -> str:
    """The reply without any sentence that quotes an internal note."""
    sentences = re.split(r"(?<=[.!?])\s+|\n+", text)
    kept = [s for s in sentences if s.strip() and not any(p in s.lower() for p in _INTERNAL_PHRASES)]
    return " ".join(kept).strip()


def honest_replacement(
    verdict: str,
    draft: str | None,
    proposed_summary: str | None,
    refused: str | None = None,
    found_times: list[str] | None = None,
) -> str:
    """The code-written reply used when the second draft still fails the gate. `refused` is the
    API's own message when it turned an action down (e.g. no permission) — the truthful reason."""
    if verdict == ROLE_NUDGE:
        return ROLE_REPLY
    if proposed_summary:
        return f"Ready for your OK: {proposed_summary}. Press **Confirm** on the card to do it."
    if verdict == LEAK_NUDGE:
        cleaned = strip_internal(draft or "")
        if cleaned and check_reply(cleaned, set(), set()) is None:
            return cleaned
        return GENERIC_REPLY
    if refused:
        return f"I couldn't do that: {refused.rstrip('.')}. Nothing was changed."
    if found_times:
        return times_reply(found_times)
    return NOTHING_ADDED_REPLY
