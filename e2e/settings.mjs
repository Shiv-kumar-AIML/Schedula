// Settings end to end against the RUNNING api + real database (docs/17_SETTINGS.md): notification
// preferences, signed-in devices, renaming the company, handing over ownership and closing it.
// Only *.skedula.test; `npm run cleanup` removes it all.
const API = 'http://localhost:4050/api/app'
const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`)
}

class Client {
  constructor() { this.cookies = {} }
  store(res) {
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const [pair] = c.split(';'); const i = pair.indexOf('=')
      const k = pair.slice(0, i), v = pair.slice(i + 1)
      if (/Expires=Thu, 01 Jan 1970/i.test(c) || v === '') delete this.cookies[k]; else this.cookies[k] = v
    }
  }
  header() { return Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join('; ') }
  async req(method, path, body) {
    if (!this.cookies['XSRF-TOKEN']) this.store(await fetch(`${API}/auth/config`, { headers: { Cookie: this.header() } }))
    const h = { Cookie: this.header() }
    if (body !== undefined) h['Content-Type'] = 'application/json'
    if (method !== 'GET') h['X-XSRF-TOKEN'] = decodeURIComponent(this.cookies['XSRF-TOKEN'] ?? '')
    const res = await fetch(`${API}${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' })
    this.store(res)
    const text = await res.text()
    let data; try { data = JSON.parse(text) } catch { data = text }
    return { status: res.status, data }
  }
  get(p) { return this.req('GET', p) }
  post(p, b = {}) { return this.req('POST', p, b) }
  patch(p, b) { return this.req('PATCH', p, b) }
  del(p) { return this.req('DELETE', p) }
}

const register = (c, first, email, org) =>
  c.post('/auth/register', { firstName: first, lastName: 'Test', email, password: 'e2e-pass-1234', organizationName: org, timezone: 'Asia/Kolkata' })
const inDays = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const joinCompany = async (owner, first, email) => {
  const c = new Client()
  await register(c, first, email, `${first} Own`)
  const inv = await owner.post('/invitations', { email })
  const token = inv.data.url.split('/invite/')[1]
  const r = await c.post('/invitations/accept', { token })
  return { client: c, orgId: r.data.organizationId, userId: (await c.get('/auth/me')).data.user.id }
}

const notes = async (c) => (await c.get('/notifications')).data.notifications ?? []

const run = async () => {
  // ── Setup: a company with an owner, an HR person and a member ────────────
  const owner = new Client()
  let r = await register(owner, 'Shiv', 'shiv@settings.skedula.test', 'E2E Settings Co')
  check('owner creates the company', r.status === 201)
  const ownerId = (await owner.get('/auth/me')).data.user.id
  const hr = await joinCompany(owner, 'Hema', 'hema@settings.skedula.test')
  const mem = await joinCompany(owner, 'Manu', 'manu@settings.skedula.test')
  r = await owner.patch(`/members/${hr.userId}`, { role: 'HR' })
  check('Hema is made HR', r.status === 200)

  // ── Notifications ────────────────────────────────────────────────────────
  r = await mem.client.get('/notifications/preferences')
  const kinds = (r.data.preferences ?? []).map((p) => p.kind)
  check('a member sees their notification kinds', r.status === 200 && kinds.includes('task.comment') && kinds.includes('chat.message'))
  check('…but not HR’s', !kinds.includes('employee.joined'))
  r = await hr.client.get('/notifications/preferences')
  check('HR also sees “someone joined”', (r.data.preferences ?? []).some((p) => p.kind === 'employee.joined'))
  r = await mem.client.req('PUT', '/notifications/preferences', { kind: 'task.assigned', bell: false })
  check('a task given to you can’t be silenced', r.status === 400)
  r = await mem.client.req('PUT', '/notifications/preferences', { kind: 'task.cancelled', bell: false })
  check('a member turns off “task cancelled”', r.status === 200 && r.data.preferences.find((p) => p.kind === 'task.cancelled')?.bell === false)

  r = await owner.post('/tasks', { title: 'Settings check', assigneeUserId: mem.userId })
  const taskId = r.data.task?.id
  await wait(300)
  check('“task given” still reaches the bell', (await notes(mem.client)).some((n) => n.kind === 'task.assigned' && n.entityId === taskId))
  r = await owner.post(`/tasks/${taskId}/status`, { status: 'CANCELLED' })
  await wait(300)
  check('…and the cancelled one doesn’t', r.status === 200 && !(await notes(mem.client)).some((n) => n.kind === 'task.cancelled' && n.entityId === taskId), `status ${r.status}`)

  // ── Devices ──────────────────────────────────────────────────────────────
  const second = new Client()
  r = await second.post('/auth/login', { email: 'manu@settings.skedula.test', password: 'e2e-pass-1234' })
  check('Manu signs in on a second device', r.status === 200)
  r = await mem.client.get('/auth/sessions')
  const sessions = r.data.sessions ?? []
  check('both devices are listed, this one marked', sessions.length >= 2 && sessions.filter((s) => s.current).length === 1)
  const other = sessions.find((s) => !s.current)
  r = await owner.del(`/auth/sessions/${other.id}`)
  check('someone else can’t sign Manu’s device out', r.status === 404)
  r = await mem.client.del(`/auth/sessions/${sessions.find((s) => s.current).id}`)
  check('this device is signed out with Sign out, not here', r.status === 400)
  r = await mem.client.post('/auth/sessions/sign-out-others')
  check('“sign out everywhere else”', r.status === 200 && r.data.signedOut >= 1)
  r = await second.post('/auth/refresh')
  check('…and the other device can’t refresh any more', r.status === 401)
  r = await mem.client.get('/auth/me')
  check('this device stays signed in', r.status === 200)

  // ── Company ──────────────────────────────────────────────────────────────
  r = await hr.client.patch('/company/settings', { name: 'ashiq@settings.skedula.test' })
  check('an email isn’t a company name', r.status === 400)
  r = await hr.client.patch('/company/settings', { name: 'Settings Roots' })
  check('HR renames the company', r.status === 200 && r.data.organization.name === 'Settings Roots')
  r = await mem.client.get('/auth/me')
  check('everyone sees the new name', r.data.organization?.name === 'Settings Roots')
  r = await mem.client.patch('/company/settings', { name: 'Mine' })
  check('a member can’t rename it', r.status === 403)
  r = await hr.client.patch('/organization', { autoJoinEnabled: true })
  check('auto-join stays with the owner and admins', r.status === 403)

  // ── Ownership and closing ────────────────────────────────────────────────
  r = await hr.client.post('/organization/transfer-ownership', { userId: hr.userId })
  check('HR can’t take ownership', r.status === 403)
  r = await owner.post('/organization/transfer-ownership', { userId: hr.userId })
  check('the owner hands the company to Hema', r.status === 200)
  r = await owner.get('/auth/me')
  check('Shiv is now an admin', r.data.role === 'ADMIN')
  r = await hr.client.get('/auth/me')
  check('Hema is the owner', r.data.role === 'OWNER')
  r = await owner.post('/organization/close', { confirmName: 'Settings Roots' })
  check('an admin can’t close it', r.status === 403)
  r = await hr.client.post('/organization/close', { confirmName: 'Settings' })
  check('closing needs the exact name', r.status === 400)
  r = await hr.client.post('/organization/close', { confirmName: 'settings roots' })
  check('the owner closes the company', r.status === 200)
  r = await mem.client.get('/tasks')
  check('members lose access at once', r.status === 403)
  r = await hr.client.get('/auth/me')
  check('the owner moved to another workspace of theirs', r.status === 200 && r.data.organization?.name !== 'Settings Roots')
  check('the closed company is gone from their list', !(r.data.organizations ?? []).some((o) => o.name === 'Settings Roots'))
  void ownerId

  const failed = results.filter((x) => !x.ok)
  console.log(`\n${results.length - failed.length}/${results.length} passed`)
  if (failed.length) process.exitCode = 1
}

run().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
