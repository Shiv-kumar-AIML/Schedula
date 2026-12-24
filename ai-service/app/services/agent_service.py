"""Pimon's agent loop: model → tools → model … → answer.

One turn:
  1. Load who the user is (/auth/me through the API) and build the system prompt.
  2. Offer only the tools this message needs (agent/tool_planner.py).
  3. Let the model call tools for up to MAX_TOOL_ROUNDS rounds. Arguments are validated,
     the action level is enforced (agent/policies.py), and every call goes through the API
     as the acting user.
  4. Stream the final answer.

Yields event dicts that generation_service turns into SSE frames:
  {"type": "content", "delta"} · {"type": "tool_start", "name", "label"} · {"type": "tool_end", "name"}
  {"type": "reset"}  — discard streamed text (the model went on to call tools)
  {"type": "approval_required", "approval"}  — a CHANGE was proposed; the app shows a confirm card
  {"type": "done", "content", "model", "tokens_used", "trace"}  — trace = tool-call rows to persist
"""

import asyncio
import json
from collections.abc import AsyncIterator, Callable
from typing import Any

from pydantic import ValidationError

from app.agent.policies import (
    APPROVAL_NOT_AVAILABLE,
    WAITING_FOR_APPROVAL,
    requires_approval,
    runs_in_parallel,
)
from app.agent.reply_gate import ACTION_TOOLS, GENERIC_REPLY, check_reply, honest_replacement, role_terms
from app.agent.tool_planner import ROLE_NOTE, chat_tools, requires_lookup, select_tools, withheld_tools
from app.core.config import get_settings
from app.core.logging import get_logger
from app.core.security import Actor
from app.prompts.system import build_chat_note, build_system_prompt
from app.schemas.chat import ChatContext
from app.services.business_client import BusinessApiError, BusinessClient
from app.services.llm_client import (
    ContentDelta,
    LLMClient,
    LLMResult,
    ToolCall,
    assistant_tool_call_message,
    tool_result_message,
)
from app.tools.base import ToolContext
from app.tools.calendar_tools import left_time_to_pimon
from app.tools.registry import get_tool

logger = get_logger(__name__)

# Carries a created approval from execute_tool to the loop (stripped before the model sees it).
APPROVAL_KEY = "_approval"
# How the API names Pimon's own messages in a chat's context.
PIMON_NAME = "Pimon"


async def execute_tool(ctx: ToolContext, call: ToolCall, allowed: set[str] | None = None) -> Any:
    """Run one model-requested tool call. Never raises: every failure becomes a result the
    model can read and explain. `allowed` = the tools offered this round: a model naming any
    other registered tool (or any tool on the no-tools final round) gets "unknown tool"."""
    tool = get_tool(call.name)
    if tool is not None and not tool.allowed_for(ctx.role):
        # The model reached for a tool the user's role doesn't have (it wasn't offered).
        return {
            "error": f"This user can't do this ({tool.plain or tool.name}); HR or their manager does it.",
            "next_step": (
                "Tell the user, in one short sentence, that their HR or manager does this. "
                "Don't try another tool."
            ),
        }
    if tool is None or (allowed is not None and call.name not in allowed):
        return {"error": f"Unknown tool '{call.name}'."}
    if requires_approval(tool.level) and not tool.approval_action:
        return {"error": APPROVAL_NOT_AVAILABLE}
    try:
        raw = json.loads(call.arguments or "{}")
        args = tool.args_model.model_validate(raw)
    except (json.JSONDecodeError, ValidationError) as exc:
        return {"error": f"Invalid arguments for {tool.name}: {exc}"}
    try:
        if requires_approval(tool.level):
            # Never executed here: the handler only builds the operation; the API stores it and
            # the person confirms it in the app (docs/06 "Approval flow").
            operation = await tool.handler(ctx, args)
            if "error" in operation:
                return operation
            created = await ctx.client.create_approval(tool.approval_action, operation)
            approval = created["approval"]
            return {
                "status": "waiting_for_user_approval",
                "what_will_happen": approval.get("summary"),
                "details": approval.get("details"),
                "note": WAITING_FOR_APPROVAL,
                APPROVAL_KEY: approval,
            }
        return await tool.handler(ctx, args)
    except BusinessApiError as exc:
        return {"error": str(exc), "status": exc.status_code}
    except Exception as exc:
        logger.exception("Tool %s failed", tool.name)
        return {"error": f"{tool.name} failed ({type(exc).__name__}). Tell the user it could not be checked."}


class AgentService:
    def __init__(
        self,
        llm: LLMClient | None = None,
        client_factory: Callable[[Actor, str], BusinessClient] | None = None,
    ) -> None:
        self.llm = llm or LLMClient()
        self.client_factory = client_factory or (
            lambda actor, cid: BusinessClient(actor, conversation_id=cid)
        )

    async def run(
        self,
        actor: Actor,
        conversation_id: str,
        history: list[dict[str, Any]],
        user_content: str,
        chat: ChatContext | None = None,
    ) -> AsyncIterator[dict[str, Any]]:
        settings = get_settings()
        client = self.client_factory(actor, conversation_id)
        last_reply = next(
            (m["content"] for m in reversed(history) if m["role"] == "assistant" and m["content"]), ""
        )
        if chat:
            # In a team chat Pimon's previous reply is in the chat (the one replied to, if any).
            said = [m.text for m in chat.messages if m.author == PIMON_NAME]
            quoted = chat.reply_to.text if chat.reply_to and chat.reply_to.author == PIMON_NAME else None
            last_reply = quoted or (said[-1] if said else "")
        ctx = ToolContext(
            actor=actor, client=client, user_message=user_content, last_reply=last_reply or "", chat=chat
        )

        me = await client.get_me()
        role = me.get("role")
        ctx.role = role
        ctx.time_zone = (me.get("user") or {}).get("timezone")
        tools = select_tools(user_content, role=role)
        if chat:
            # Everyone in the chat reads the answer: only tools whose results are fine to share.
            tools = chat_tools(tools)
        # Work this message is about that the user's role doesn't do: say so, don't improvise.
        withheld = withheld_tools(user_content, role)
        # Facts about people/teams must come from a tool in THIS turn (see requires_lookup).
        must_look_up = requires_lookup(user_content)
        tool_schemas = [t.openai_schema() for t in tools]
        messages: list[dict[str, Any]] = [
            {
                "role": "system",
                "content": build_system_prompt(me)
                + (
                    "\n\n" + ROLE_NOTE.format(jobs=", ".join(sorted({t.plain or t.name for t in withheld})))
                    if withheld
                    else ""
                )
                + (f"\n\n{build_chat_note(chat)}" if chat else ""),
            },
            *({"role": m["role"], "content": m["content"]} for m in history),
            {"role": "user", "content": user_content},
        ]
        trace: list[dict[str, Any]] = []
        tokens_total = 0
        offered_names = {t.name for t in tools}
        # Action tools whose call really created a proposal this turn (failed calls don't count).
        proposed: set[str] = set()
        # The reply gate (agent/reply_gate.py) gets one chance per turn to send a reply back.
        gate_used = False
        # The code-written summary of the last change proposed this turn (for the honest fallback).
        proposed_summary: str | None = None
        # The API's own reason when it turned an action down this turn (permission, a rule).
        refused: str | None = None

        for round_number in range(settings.MAX_TOOL_ROUNDS + 1):
            # Last round: no tools, so the model has to answer with what it has.
            offered = tool_schemas if round_number < settings.MAX_TOOL_ROUNDS else []
            result: LLMResult | None = None
            streamed_text = False
            async for event in self.llm.stream(
                messages, offered, require_tool=must_look_up and round_number == 0 and bool(offered)
            ):
                if isinstance(event, ContentDelta):
                    streamed_text = True
                    yield {"type": "content", "delta": event.delta}
                else:
                    result = event
            assert result is not None
            tokens_total += result.tokens_used or 0

            if not result.tool_calls:
                round_offered = offered_names if offered else set()
                verdict = check_reply(
                    result.content,
                    round_offered,
                    proposed,
                    withheld_terms=role_terms({t.plain or "" for t in withheld}),
                    offering_times=bool(ctx.found_times) and not left_time_to_pimon(user_content),
                )
                if verdict and gate_used:
                    # The second draft is still untrue: send a reply written in code instead
                    # (from the proposal itself when there is one), which can't claim anything
                    # that didn't happen.
                    logger.info("Reply gate replaced a second untrue draft: %s", verdict[:60])
                    if streamed_text:
                        yield {"type": "reset"}
                    honest = honest_replacement(
                        verdict, result.content, proposed_summary, refused, ctx.found_times_text
                    )
                    yield {"type": "content", "delta": honest}
                    result = LLMResult(content=honest, model=result.model, tokens_used=result.tokens_used)
                    verdict = None
                nudge = None if gate_used else verdict
                if nudge:
                    # Discard the draft (never shown for good, never saved) and give the model one
                    # more round with the note. It's a user-role message: some models reject a
                    # system message mid-conversation.
                    gate_used = True
                    logger.info("Reply gate sent the reply back: %s", nudge[:60])
                    if streamed_text:
                        yield {"type": "reset"}
                    messages.append({"role": "assistant", "content": result.content or ""})
                    messages.append({"role": "user", "content": nudge})
                    continue
                yield {
                    "type": "done",
                    "content": result.content,
                    "model": result.model,
                    "tokens_used": tokens_total or None,
                    "trace": trace,
                }
                return

            if streamed_text:
                yield {"type": "reset"}

            assistant_msg = assistant_tool_call_message(result.content, result.tool_calls)
            messages.append(assistant_msg)
            trace.append(assistant_msg)

            round_allowed = offered_names if offered else set()
            for call in result.tool_calls:
                tool = get_tool(call.name) if call.name in round_allowed else None
                yield {
                    "type": "tool_start",
                    "name": call.name,
                    "label": tool.progress_label if tool else None,
                }

            parallel = all(
                (t := get_tool(c.name)) is not None and runs_in_parallel(t.level) for c in result.tool_calls
            )
            if parallel:
                outputs = await asyncio.gather(
                    *(execute_tool(ctx, c, round_allowed) for c in result.tool_calls)
                )
            else:
                outputs = [await execute_tool(ctx, c, round_allowed) for c in result.tool_calls]

            for call, output in zip(result.tool_calls, outputs, strict=True):
                # Only an API refusal (it carries a status) is a reason for the user; a tool's own
                # error text is an instruction for the model and is never shown.
                if (
                    call.name in ACTION_TOOLS
                    and isinstance(output, dict)
                    and output.get("error")
                    and isinstance(output.get("status"), int)
                    and 400 <= output["status"] < 500
                ):
                    refused = str(output["error"])
                if isinstance(output, dict) and APPROVAL_KEY in output:
                    approval = output.pop(APPROVAL_KEY)
                    proposed.add(call.name)
                    proposed_summary = approval.get("summary") or proposed_summary
                    yield {"type": "approval_required", "approval": approval}
                tool_msg = tool_result_message(call.id, output)
                messages.append(tool_msg)
                trace.append({**tool_msg, "name": call.name})
                yield {"type": "tool_end", "name": call.name}

        # Out of rounds while the model still asked for tools (some providers ignore tools=None on
        # the last round). End the turn honestly instead of without a reply: a waiting proposal is
        # described from its own summary, otherwise say it couldn't be finished.
        logger.warning("Agent loop ran out of rounds with tool calls pending")
        honest = honest_replacement("", None, proposed_summary) if proposed_summary else GENERIC_REPLY
        yield {"type": "content", "delta": honest}
        yield {
            "type": "done",
            "content": honest,
            "model": None,
            "tokens_used": tokens_total or None,
            "trace": trace,
        }
