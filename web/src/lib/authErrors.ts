// Messages for the ?error= codes the API's OAuth callback redirects with (api/src/routes/app/oauth.ts).
const MESSAGES: Record<string, string> = {
  session_expired: 'That sign-in took too long or was opened in another tab. Try again.',
  consent_denied: 'Sign-in was cancelled. Skedula needs access to your calendar to schedule for you.',
  sign_in_failed: 'Couldn’t finish signing in. Try again in a moment.',
  email_not_verified: 'That account’s email isn’t verified. Verify it with your provider, then try again.',
  account_disabled: 'This account has been disabled. Contact your workspace admin.',
  google_not_configured: 'Google sign-in isn’t set up on this server yet.',
  microsoft_not_configured: 'Microsoft sign-in isn’t set up on this server yet.',
  invite_not_found: 'This invite link isn’t valid. Ask for a new one.',
  invite_expired: 'This invite has expired. Ask for a new one.',
  invite_email_mismatch: 'This invite was sent to a different email. Sign in with that account.',
  invite_domain_mismatch: 'This workspace only admits company email accounts. Sign in with your work email, not a personal one.',
}

export const authErrorMessage = (code: string | null) => (code ? (MESSAGES[code] ?? MESSAGES.sign_in_failed) : null)
