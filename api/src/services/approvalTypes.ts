import type { ApprovalRequest } from '@prisma/client';
import type { Request } from 'express';

// Shapes shared by every approvable action (ApprovalService.ts registers them).

export interface Described {
  summary: string;
  details: string[];
}

export interface ActionResult {
  entityId: string;
  text: string;
  /**
   * A secret the person needs once, such as a joining link. Returned only in the confirm
   * response to the person's own session; never stored on the approval, so Pimon (which can
   * read approvals) never sees it.
   */
  reveal?: { label: string; url: string };
}

export type Rejected = { ok: false; message: string };

export interface ActionDef<V extends { ok: true; input: unknown } = { ok: true; input: unknown }> {
  /** Parses the payload and checks it with the requester's CURRENT permissions. Writes nothing. */
  validate: (organizationId: string, userId: string, payload: unknown) => Promise<V | Rejected>;
  /** The card's words, written by code from the validated input — never by the model. */
  /**
   * Runs once, when Pimon proposes it (not on Confirm): adds what the person should know before
   * they say yes, e.g. who is busy then. The result is what gets stored and hashed.
   */
  prepare?: (organizationId: string, userId: string, checked: V) => Promise<V>;
  describe: (checked: V) => Described;
  execute: (req: Request, checked: V) => Promise<ActionResult>;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyActionDef = ActionDef<any>;

/** A rule failed when running a confirmed action: the approval FAILS with this message. */
export class ActionError extends Error {}

export const approvalSelect = {
  id: true,
  requesterId: true,
  conversationId: true,
  action: true,
  summary: true,
  details: true,
  status: true,
  expiresAt: true,
  createdAt: true,
  decidedAt: true,
  resultText: true,
  resultEntityId: true,
} as const;

type ApprovalFields = Pick<ApprovalRequest, keyof typeof approvalSelect>;

/** The shape the app and Pimon see. */
export const toApprovalDto = (a: ApprovalFields) => ({
  id: a.id,
  // Who asked for it: only they can confirm or cancel (in a chat, others just see the card).
  requesterId: a.requesterId,
  conversationId: a.conversationId,
  action: a.action,
  summary: a.summary,
  details: a.details,
  // An unanswered request past its time reads as expired, even before anyone touches it.
  status: a.status === 'PENDING' && a.expiresAt.getTime() < Date.now() ? 'EXPIRED' : a.status,
  expiresAt: a.expiresAt.toISOString(),
  createdAt: a.createdAt.toISOString(),
  decidedAt: a.decidedAt?.toISOString() ?? null,
  resultText: a.resultText,
  resultEntityId: a.resultEntityId,
});
