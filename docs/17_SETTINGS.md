# 17 — Settings

One place for **you** and, if it's your job, for **the company** (D39). Design:
the "Skedula settings design" artifact (screens, role table, phone view). Route:
`/app/settings/:section` (`web/src/pages/Settings.tsx`, sections in `lib/settingsSections.ts`).

## Sections

| Section | Key | Who | What | API |
|---|---|---|---|---|
| Profile | `profile` | everyone | Name (work email locked), about you, skills, emergency contact; HR's job facts read-only with "Tell HR" | `PATCH /profile`, `GET /employees/me`, `PUT /employees/me/personal`, `POST /employees/me/report` |
| Working hours & calendar | `working-hours` | everyone | Days, hours, timezone (Pimon books only inside them); Google / Microsoft connection | `GET /calendar/me`, `PUT /calendar/working-hours` |
| Notifications | `notifications` | everyone | Per kind: in the bell, and as a pop-up | `GET / PUT /notifications/preferences` |
| Appearance | `appearance` | everyone | Light, dark, match device (this browser) | — (`lib/theme.ts`) |
| Sign-in & security | `security` | everyone | Where you're signed in; sign one device or all others out | `GET /auth/sessions`, `DELETE /auth/sessions/{id}`, `POST /auth/sessions/sign-out-others` |
| Company details | `company` | owner, admin, HR | Company name (never an email), domain (locked), timezone, leave year, weekend | `GET /company/setup`, `PATCH /company/settings` |
| Departments & offices | `structure` | owner, admin, HR | The org chart's departments; offices | `/company/departments`, `/company/locations` |
| How people join | `joining` | owner, admin, HR | Auto-join for the company domain (owner/admin switch it); join links (≤ 3 days) | `PATCH /organization`, `/employees/join-links` |
| Roles & access | `roles` | owner, admin | Roles, remove access, invites (moved from People → Access) | `/members`, `/invitations` |
| Ownership & closing | `danger` | owner | Transfer ownership; close the company | `POST /organization/transfer-ownership`, `POST /organization/close` |
| Plan & billing | `billing` | owner, admin | "Soon" | — |

A section the role doesn't have isn't in the menu, and its URL goes back to `/app/settings`;
the API refuses the call anyway (D38). On a phone `/app/settings` is the list; each section opens
on its own with a back link. Company setup (`/app/company/setup`) stays as the first-run checklist
and reuses the same forms (`components/company/CompanyForms.tsx`).

## Notifications

`NOTIFICATION_KINDS` in `api/src/services/NotificationService.ts` is the catalogue: label, who
can receive it (`roles`), whether it asks the person to act (`required`: always in the bell, only
its pop-up can be switched off), and pop-up-only kinds (`chat.message`, which has
its own badge). Calls, urgent meetings and invites are `required` (D45, D46). `NotificationPreference` stores only what someone changed; no row = on.
`notify()` skips saving and pushing a kind whose bell is off. The web app loads the preferences once
(`useNotificationStore.loadPreferences`) and `ChatRealtime` checks `wantsPopup(kind)` before every
toast. A new notification kind is added to the catalogue in the same change.

## Devices

`UserSession` keeps `deviceLabel` ("Chrome on Linux", from the User-Agent, `utils/deviceLabel.ts`,
display only) and `lastSeenAt` (bumped on each refresh). The list and sign-out routes use
`authenticateIdentity`, so they never accept the internal key (Pimon can't see your devices).
Signing a device out deletes its session: its refresh fails at once and its access token runs out
within 15 minutes. "This device" can't be signed out here; that is Sign out.

## Ownership and closing

- **Transfer**: the owner picks an active member; they become OWNER and the owner becomes ADMIN in
  one transaction. Audited `organization.ownership_transferred`.
- **Close**: the owner types the company's name. `Organization.isActive = false`, auto-join off,
  open invitations revoked. Every route already refuses an inactive workspace
  (`ORGANIZATION_ACCESS_REVOKED`), it drops out of everyone's workspace list, and the owner's session
  moves to another workspace of theirs or to onboarding. **Nothing is deleted** (HR records end by
  status, D33). Audited `organization.closed`.

## Pimon

`change_company_settings` can also rename the company (approval card "Rename the company to …",
people admins only). Notification, device and ownership changes are not Pimon tools: they are
personal or rare and dangerous, and stay manual.
