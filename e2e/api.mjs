// End-to-end checks against the RUNNING api (4050) + ai-service (4053) + real database.
// Only creates users/orgs on @skedula.test; cleanup is done separately.
const API = 'http://localhost:4050/api/app'
const AI = 'http://localhost:4053'
const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`)
}

class Client {
  constructor(label) { this.label = label; this.cookies = {} }
  store(res) {
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const [pair] = c.split(';'); const i = pair.indexOf('=')
      const k = pair.slice(0, i), v = pair.slice(i + 1)
      if (/Expires=Thu, 01 Jan 1970/i.test(c) || v === '') delete this.cookies[k]; else this.cookies[k] = v
    }
  }
  header() { return Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join('; ') }
  async req(method, path, body, { csrf = true, raw = false, headers = {} } = {}) {
    if (!this.cookies['XSRF-TOKEN']) { const r = await fetch(`${API}/auth/config`, { headers: { Cookie: this.header() } }); this.store(r) }
    const h = { Cookie: this.header(), ...headers }
    if (body !== undefined) h['Content-Type'] = 'application/json'
    if (csrf && method !== 'GET') h['X-XSRF-TOKEN'] = decodeURIComponent(this.cookies['XSRF-TOKEN'] ?? '')
    const res = await fetch(`${API}${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' })
    this.store(res)
    if (raw) return res
    const text = await res.text()
    let data; try { data = JSON.parse(text) } catch { data = text }
    return { status: res.status, data, headers: res.headers }
  }
  get(p, o) { return this.req('GET', p, undefined, o) }
  post(p, b = {}, o) { return this.req('POST', p, b, o) }
  patch(p, b, o) { return this.req('PATCH', p, b, o) }
  del(p, o) { return this.req('DELETE', p, undefined, o) }
}

const register = async (c, first, email, org) =>
  c.post('/auth/register', { firstName: first, email, password: 'e2e-pass-1234', organizationName: org, timezone: 'Asia/Kolkata' })

const run = async () => {
  // ── A. Sign-in, CSRF, sessions ───────────────────────────────────────────
  const owner = new Client('owner')
  const cfg = await owner.get('/auth/config')
  check('auth config: google on, microsoft off, dev password on', cfg.data.providers?.google === true && cfg.data.providers?.microsoft === false && cfg.data.passwordLogin === true)

  let r = await register(owner, 'Olivia', 'owner@skedula.test', 'E2E Org A')
  check('register owner → 201 with workspace', r.status === 201 && !!r.data.organizationId, `status ${r.status}`)
  const orgA = r.data.organizationId
  r = await owner.get('/auth/me')
  check('/auth/me shows OWNER of E2E Org A', r.data.role === 'OWNER' && r.data.organization?.name === 'E2E Org A')
  const ownerId = r.data.user.id

  r = await owner.post('/teams', { name: 'No CSRF' }, { csrf: false })
  check('write without CSRF header → 403', r.status === 403)

  const wrongPw = new Client('x'); r = await wrongPw.post('/auth/login', { email: 'owner@skedula.test', password: 'nope-nope-1' })
  const noUser = new Client('y'); const r2 = await noUser.post('/auth/login', { email: 'ghost@skedula.test', password: 'nope-nope-1' })
  check('wrong password and unknown email give the same 401 message', r.status === 401 && r2.status === 401 && r.data.message === r2.data.message)

  const oldRefresh = owner.cookies.skedula_refresh_token
  r = await owner.post('/auth/refresh')
  check('refresh → 200 and rotates the refresh token', r.status === 200 && owner.cookies.skedula_refresh_token !== oldRefresh)
  const replay = new Client('replay'); replay.cookies = { ...owner.cookies, skedula_refresh_token: oldRefresh }
  r = await replay.post('/auth/refresh')
  check('old (rotated) refresh token is rejected', r.status === 401)

  const forged = new Client('forged'); forged.cookies.skedula_access_token = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4Iiwib3JnIjoieSJ9.bad'
  r = await forged.get('/teams'); check('forged access token → 401', r.status === 401)

  // ── B. Onboarding (user without a workspace) ─────────────────────────────
  const nayi = new Client('nayi')
  r = await nayi.post('/auth/login', { email: 'nayi@skedula.test', password: 'nayi-pass-1234' })
  check('no-workspace user can sign in (onboarding session)', r.status === 200 && r.data.organizationId === null)
  r = await nayi.get('/auth/me'); check('/auth/me: organization null while onboarding', r.status === 200 && r.data.organization === null)
  r = await nayi.get('/teams'); check('workspace routes say NO_WORKSPACE', r.status === 403 && r.data.code === 'NO_WORKSPACE')

  // ── C. Invitations ──────────────────────────────────────────────────────
  r = await owner.post('/invitations', {})
  const linkToken = r.data.url?.split('/invite/')[1]
  check('owner creates a link invite (URL returned once)', r.status === 201 && !!linkToken)
  r = await owner.get(`/invitations/preview/${linkToken}`, { csrf: false })
  check('public preview shows workspace + inviter', r.status === 200 && r.data.organizationName === 'E2E Org A' && r.data.invitedBy === 'Olivia')

  const raj = new Client('raj')
  await register(raj, 'Raj', 'raj@skedula.test', 'Raj Freelance')
  r = await raj.post('/invitations/accept', { token: linkToken })
  check('Raj accepts link invite → joins Org A (session switched)', r.status === 200 && r.data.organizationId === orgA)
  r = await raj.get('/auth/me'); const rajId = r.data.user.id
  check('Raj now has 2 workspaces, active = Org A, role MEMBER', r.data.organizations.length === 2 && r.data.organization.id === orgA && r.data.role === 'MEMBER')

  const suraj = new Client('suraj'); await register(suraj, 'Suraj', 'suraj@skedula.test', 'Suraj Own')
  const dev = new Client('dev'); await register(dev, 'Dev', 'dev@skedula.test', 'Dev Own')
  r = await owner.post('/invitations', { email: 'suraj@skedula.test' })
  const surajToken = r.data.url.split('/invite/')[1]
  r = await dev.post('/invitations/accept', { token: surajToken })
  check('email invite refused for a different account (403)', r.status === 403 && r.data.code === 'INVITE_EMAIL_MISMATCH')
  r = await suraj.post('/invitations/accept', { token: surajToken })
  check('email invite accepted by its addressee', r.status === 200)
  r = await suraj.get('/auth/me'); const surajId = r.data.user.id
  r = await dev.post('/invitations/accept', { token: surajToken })
  check('used email invite cannot be reused (410)', r.status === 410)

  r = await owner.post('/invitations', { email: 'nayi@skedula.test', role: 'MANAGER' })
  r = await nayi.get('/auth/me')
  const pending = r.data.pendingInvitations?.[0]
  check('onboarding user sees the email invite addressed to them', pending?.organization?.name === 'E2E Org A' && pending.role === 'MANAGER')
  r = await nayi.post('/invitations/accept', { invitationId: pending.id })
  r = await nayi.get('/auth/me')
  check('…and joins by invitation id as MANAGER', r.data.organization?.id === orgA && r.data.role === 'MANAGER')
  const nayiId = r.data.user.id

  r = await raj.post('/invitations', {}); check('a MEMBER cannot create invites (403)', r.status === 403)
  r = await owner.post('/invitations', {})
  const revokeMe = r.data
  const list = await owner.get('/invitations')
  r = await owner.del(`/invitations/${revokeMe.invitation.id}`)
  const prev = await owner.get(`/invitations/preview/${revokeMe.url.split('/invite/')[1]}`)
  check('revoked link stops working (preview 404)', r.status === 200 && prev.status === 404 && list.data.invitations.length >= 2)

  // ── D. Members & roles ─────────────────────────────────────────────────
  r = await owner.get('/members')
  check('members list has 4 people with calendar status', r.data.members?.length === 4 && r.data.members.every((m) => typeof m.calendarConnected === 'boolean'))
  r = await raj.patch(`/members/${surajId}`, { role: 'ADMIN' }); check('MEMBER cannot change roles (403)', r.status === 403)
  r = await owner.patch(`/members/${rajId}`, { role: 'ADMIN' }); check('owner promotes Raj to ADMIN', r.status === 200)
  r = await raj.post('/invitations', { role: 'ADMIN' }); check('ADMIN cannot invite another ADMIN (403)', r.status === 403)
  r = await raj.patch(`/members/${ownerId}`, { role: 'MEMBER' }); check('ADMIN cannot touch the OWNER (403)', r.status === 403)
  r = await owner.patch(`/members/${ownerId}`, { role: 'MEMBER' }); check('nobody can change themselves (403)', r.status === 403)
  r = await owner.patch(`/members/${rajId}`, { role: 'MEMBER' }); check('owner demotes Raj back to MEMBER', r.status === 200)

  // ── E. Teams as groups ─────────────────────────────────────────────────
  r = await raj.post('/teams', { name: 'Dev Team', memberIds: [surajId] })
  check('a regular MEMBER can’t create a team (D38)', r.status === 403)
  r = await owner.post('/teams', { name: 'Dev Team', memberIds: [rajId, surajId] })
  const devTeam = r.data.team
  check('the owner creates a team', r.status === 201 && devTeam.members.find((m) => m.userId === ownerId)?.role === 'LEAD')
  r = await owner.patch(`/teams/${devTeam.id}/members/${rajId}`, { role: 'LEAD' })
  check('…and makes Raj its lead', r.status === 200)
  r = await owner.del(`/teams/${devTeam.id}/members/${ownerId}`)
  check('…then leaves it to Raj', r.status === 200)
  r = await owner.post('/teams', { name: 'Dev Team' }); check('duplicate team name → 409', r.status === 409)
  r = await suraj.post(`/teams/${devTeam.id}/members`, { userIds: [nayiId] }); check('plain team member cannot add people (403)', r.status === 403)
  r = await raj.post(`/teams/${devTeam.id}/members`, { userIds: [nayiId, ownerId] }); check('lead adds people', r.status === 201 && r.data.added === 2)
  r = await owner.post('/teams', { name: 'Interview Panel', memberIds: [surajId, rajId] })
  r = await owner.post('/teams', { name: 'AI Team', memberIds: [rajId, surajId] })
  const aiTeam = r.data.team
  r = await suraj.get('/teams?mine=true')
  check('one person in many teams: Suraj is in 3', r.data.teams.length === 3 && r.data.teams.every((t) => t.myRole))
  r = await raj.patch(`/teams/${devTeam.id}/members/${rajId}`, { role: 'MEMBER' }); check('last lead cannot step down (409)', r.status === 409)
  r = await raj.del(`/teams/${devTeam.id}/members/${rajId}`); check('last lead cannot leave while others remain (409)', r.status === 409)
  r = await raj.patch(`/teams/${devTeam.id}/members/${surajId}`, { role: 'LEAD' }); check('lead makes Suraj a lead too', r.status === 200)
  r = await raj.del(`/teams/${devTeam.id}/members/${rajId}`); check('now Raj can leave', r.status === 200)
  r = await suraj.patch(`/teams/${devTeam.id}`, { name: 'Dev Team 2' }); check('new lead renames the team', r.status === 200 && r.data.team.name === 'Dev Team 2')
  r = await nayi.patch(`/teams/${aiTeam.id}`, { name: 'x' }); check('workspace MANAGER can manage any team', r.status === 200)
  await owner.patch(`/teams/${aiTeam.id}`, { name: 'AI Team' })

  // Cross-tenant: Dev (only in "Dev Own") must not see Org A's team.
  r = await dev.get(`/teams/${aiTeam.id}`); check('another workspace\'s team → 404', r.status === 404)
  r = await owner.post(`/teams/${aiTeam.id}/members`, { userIds: [(await dev.get('/auth/me')).data.user.id] })
  check('cannot add someone from another workspace (400)', r.status === 400)

  // ── F. Removal and return ───────────────────────────────────────────────
  r = await owner.patch(`/members/${surajId}`, { isActive: false }); check('owner removes Suraj', r.status === 200)
  r = await suraj.get('/teams'); check('Suraj\'s next request in Org A is refused (403 revoked)', r.status === 403 && r.data.code === 'ORGANIZATION_ACCESS_REVOKED')
  r = await owner.get(`/teams/${aiTeam.id}`); check('…and he was taken out of every team', !r.data.team.members.some((m) => m.userId === surajId))
  r = await owner.post('/invitations', { email: 'suraj@skedula.test' })
  r = await suraj.post('/invitations/accept', { token: r.data.url.split('/invite/')[1] })
  r = await suraj.get('/teams'); check('re-invited Suraj is back in', r.status === 200)

  // ── G. Workspace switcher ───────────────────────────────────────────────
  const rajMe = await raj.get('/auth/me')
  const rajOwn = rajMe.data.organizations.find((o) => o.name === 'Raj Freelance')
  r = await raj.post('/auth/switch-organization', { organizationId: rajOwn.id })
  const after = await raj.get('/auth/me')
  check('switch workspace changes the active one', r.status === 200 && after.data.organization.id === rajOwn.id && after.data.role === 'OWNER')
  r = await raj.post('/auth/switch-organization', { organizationId: (await dev.get('/auth/me')).data.organization.id })
  check('cannot switch into a workspace you are not in (404)', r.status === 404)
  await raj.post('/auth/switch-organization', { organizationId: orgA })

  // ── H. Pimon end to end (real LLM) ─────────────────────────────────────
  const ask = async (c, message, conversationId) => {
    const res = await c.req('POST', '/ai/chat/stream', { message, conversationId }, { raw: true })
    const text = await res.text()
    const frames = text.split('\n\n').filter((l) => l.startsWith('data: ')).map((l) => JSON.parse(l.slice(6)))
    return { status: res.status, frames, reply: frames.find((f) => f.type === 'done')?.message?.content ?? '', tools: frames.filter((f) => f.type === 'tool_start').map((f) => f.name), cid: frames.find((f) => f.type === 'conversation_id')?.conversationId }
  }
  let t0 = Date.now()
  let p = await ask(raj, 'Which teams am I on? Just list their names.')
  const secs = ((Date.now() - t0) / 1000).toFixed(1)
  check('Pimon uses list_teams and names Raj\'s real teams', p.status === 200 && p.tools.includes('list_teams') && /AI Team/i.test(p.reply) && /Interview Panel/i.test(p.reply), `${secs}s, tools=${p.tools}, reply="${p.reply.replace(/\s+/g, ' ').slice(0, 140)}"`)
  check('Pimon does not invent: Dev Team 2 (he left) is not claimed', !/Dev Team/i.test(p.reply), p.reply.slice(0, 80))
  const cid = p.cid
  p = await ask(raj, 'Who leads the AI Team?', cid)
  check('follow-up in same conversation uses tools again', p.tools.length > 0 && /Olivia/i.test(p.reply), `tools=${p.tools}, reply="${p.reply.replace(/\s+/g, ' ').slice(0, 120)}"`)
  r = await raj.get(`/ai/conversations/${cid}/messages`)
  check('conversation persisted (4 visible messages)', r.status === 200 && r.data.length === 4, `got ${r.data.length}`)
  r = await owner.get(`/ai/conversations/${cid}/messages`); check('another user cannot read Raj\'s conversation (404)', r.status === 404)
  r = await owner.patch(`/ai/conversations/${cid}`, { title: 'hijack' }); check('another user cannot rename Raj\'s conversation (404)', r.status === 404)
  r = await owner.del(`/ai/conversations/${cid}`); check('another user cannot delete Raj\'s conversation (404)', r.status === 404)
  r = await raj.patch(`/ai/conversations/${cid}`, { title: 'Team questions' })
  const renamedList = await raj.get('/ai/conversations')
  check('Raj renames his Pimon conversation', r.status === 200 && renamedList.data.some((c) => c.id === cid && c.title === 'Team questions'))
  r = await raj.del(`/ai/conversations/${cid}`)
  const afterDelete = await raj.get(`/ai/conversations/${cid}/messages`)
  check('Raj deletes it, and its messages are gone too', r.status === 204 && afterDelete.status === 404)
  r = await raj.post('/ai/chat', { conversationId: 'not-a-uuid', message: 'hi' }); check('invalid conversation id → 400', r.status === 400)

  const devP = await ask(dev, 'Which teams exist in my workspace?')
  check('tenant isolation: Pimon in another workspace sees none of Org A\'s teams', devP.status === 200 && !/AI Team|Interview Panel/i.test(devP.reply), devP.reply.replace(/\s+/g, ' ').slice(0, 120))

  p = await ask(raj, 'Book a meeting with Suraj tomorrow at 3pm.')
  check('Pimon does not pretend to book (booking not built yet)', !/(booked|scheduled|i have set up|invite (has been|was) sent)/i.test(p.reply) || /can't|cannot|not (yet )?available|isn't available/i.test(p.reply), p.reply.replace(/\s+/g, ' ').slice(0, 160))

  // ── I. Service-to-service security ──────────────────────────────────────
  let res = await fetch(`${AI}/internal/conversations`); check('ai-service /internal without key → 401', res.status === 401)
  res = await fetch(`${API}/teams`, { headers: { 'X-Internal-Service-Key': 'wrong-key', 'X-User-Id': rajId, 'X-Organization-Id': orgA } })
  check('API with a wrong internal key → 401', res.status === 401)

  // ── J. OAuth (our side) ────────────────────────────────────────────────
  const o = new Client('oauth')
  res = await o.req('GET', '/auth/google', undefined, { raw: true })
  const loc = new URL(res.headers.get('location'))
  check('Google start: 302 to Google with PKCE + state + calendar scopes', res.status === 302 && loc.host === 'accounts.google.com' && loc.searchParams.get('code_challenge_method') === 'S256' && /calendar\.events/.test(loc.searchParams.get('scope')))
  res = await o.req('GET', '/auth/google/callback?code=x&state=forged', undefined, { raw: true })
  check('callback with a forged state → back to sign-in (session_expired)', /error=session_expired/.test(res.headers.get('location')))
  res = await o.req('GET', '/auth/google', undefined, { raw: true })
  const st = new URL(res.headers.get('location')).searchParams.get('state')
  res = await o.req('GET', `/auth/google/callback?error=access_denied&state=${st}`, undefined, { raw: true })
  check('user cancels on Google → consent_denied message', /error=consent_denied/.test(res.headers.get('location')))
  res = await o.req('GET', '/auth/microsoft', undefined, { raw: true })
  check('Microsoft not configured → friendly error', /microsoft_not_configured/.test(res.headers.get('location')))

  // ── K. Logout ─────────────────────────────────────────────────────────
  r = await raj.post('/auth/logout')
  const meAfter = await raj.get('/auth/me')
  check('logout ends the session', r.status === 200 && meAfter.status === 401)

  const failed = results.filter((x) => !x.ok)
  console.log(`\n${results.length - failed.length}/${results.length} passed`)
  if (failed.length) console.log('FAILED:', failed.map((f) => f.name))
}

run().catch((e) => { console.error('CRASH', e); process.exit(1) })
