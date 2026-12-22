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
  describe: (checked: V) => Described;
  execute: (req: Request, checked: V) => Promise<ActionResult>;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyActionDef = ActionDef<any>;

/** A rule failed when running a confirmed action: the approval FAILS with this message. */
export class ActionError extends Error {}
