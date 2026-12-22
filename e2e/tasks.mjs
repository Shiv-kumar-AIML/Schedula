// Tasks end to end against the RUNNING api + real database (docs/16_TASKS.md): who may give whom
// work, notifications on assign / done / comment, who can see and change a task, team tasks, and
// another company seeing none of it. Only *.skedula.test; `npm run cleanup` removes it all.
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
  // ── Setup: a company with an owner and three people ──────────────────────
  const owner = new Client()
  let r = await register(owner, 'Shiv', 'shiv@tasks.skedula.test', 'E2E Tasks Co')
  check('owner creates the company', r.status === 201)
  const ownerId = (await owner.get('/auth/me')).data.user.id
  const asha = await joinCompany(owner, 'Asha', 'asha@tasks.skedula.test')
  const ben = await joinCompany(owner, 'Ben', 'ben@tasks.skedula.test')
  const cara = await joinCompany(owner, 'Cara', 'cara@tasks.skedula.test')
  check('three people join', !!asha.userId && !!ben.userId && !!cara.userId && asha.orgId === ben.orgId)

  // ── Giving work ──────────────────────────────────────────────────────────
  r = await owner.post('/tasks', { title: 'Q4 report', assigneeUserId: asha.userId, dueOn: inDays(3), priority: 'HIGH' })
  check('the owner gives Asha a task', r.status === 201 && r.data.task.assignee.userId === asha.userId && r.data.task.dueOn === inDays(3), `status ${r.status}`)
  const q4 = r.data.task.id
  await wait(300)
  check('Asha is notified', (await notes(asha.client)).some((n) => n.kind === 'task.assigned' && /gave you a task: Q4 report/.test(n.title)))
  r = await asha.client.get('/tasks?view=mine')
  check('it’s in Asha’s tasks', r.data.tasks?.some((t) => t.id === q4 && t.mine && !t.givenByMe))
  r = await owner.get('/tasks?view=given')
  check('and in the owner’s “given by me”', r.data.tasks?.some((t) => t.id === q4 && t.givenByMe))

  r = await owner.post('/tasks', { title: 'x', assigneeUserId: asha.userId, dueOn: '2027-02-30' })
  check('an impossible due date is refused', r.status === 400)

  r = await asha.client.post('/tasks', { title: 'Do my thing', assigneeUserId: ben.userId })
  check('a plain member can’t give a colleague work', r.status === 403 && r.data.code === 'CANNOT_ASSIGN')
  r = await asha.client.get('/tasks/assignable')
  check('…and the picker offers only herself', r.data.people?.length === 1 && r.data.people[0].isYou)
  r = await asha.client.post('/tasks', { title: 'Read the leave policy', assigneeUserId: asha.userId })
  check('anyone can add a task for themself', r.status === 201)

  // Asha becomes Ben's manager → she may give Ben work.
  const emps = (await owner.get('/employees')).data.employees
  const ashaEmp = emps.find((e) => e.userId === asha.userId).id
  const benEmp = emps.find((e) => e.userId === ben.userId).id
  r = await owner.patch(`/employees/${benEmp}`, { managerId: ashaEmp })
  check('the owner makes Asha Ben’s manager', r.status === 200)
  r = await asha.client.post('/tasks', { title: 'Fix the login bug', assigneeUserId: ben.userId, dueOn: inDays(1) })
  check('a manager gives her direct report work', r.status === 201, `status ${r.status}`)
  const bug = r.data.task.id
  r = await asha.client.get('/tasks?view=team')
  check('her report’s task shows in her Team view', r.data.tasks?.some((t) => t.id === bug))

  // ── Seeing and changing ──────────────────────────────────────────────────
  r = await cara.client.get(`/tasks/${bug}`)
  check('someone uninvolved can’t see it (404)', r.status === 404)
  r = await ben.client.get(`/tasks/${bug}`)
  check('Ben sees it, may update its status but not edit it', r.status === 200 && r.data.task.canUpdateStatus === true && r.data.task.canEdit === false)
  r = await ben.client.patch(`/tasks/${bug}`, { title: 'Easier' })
  check('the assignee can’t rewrite the task', r.status === 403)
  r = await ben.client.post(`/tasks/${bug}/status`, { status: 'CANCELLED' })
  check('the assignee can’t cancel it', r.status === 403)

  r = await ben.client.post(`/tasks/${bug}/comments`, { body: 'Found the cause' })
  check('Ben comments', r.status === 201)
  await wait(300)
  check('Asha hears about the comment', (await notes(asha.client)).some((n) => n.kind === 'task.comment' && /Found the cause/.test(n.body ?? '')))

  r = await ben.client.post(`/tasks/${bug}/status`, { status: 'IN_PROGRESS' })
  check('Ben starts it', r.status === 200 && r.data.task.status === 'IN_PROGRESS')
  r = await ben.client.post(`/tasks/${bug}/status`, { status: 'DONE', note: 'Fixed and deployed' })
  check('Ben marks it done with a note', r.status === 200 && r.data.task.status === 'DONE' && !!r.data.task.completedAt)
  await wait(300)
  check('Asha (who gave it, and his manager) is told it’s done', (await notes(asha.client)).some((n) => n.kind === 'task.done' && /finished “Fix the login bug”/.test(n.title)))
  r = await ben.client.get('/tasks?view=mine&status=done')
  check('it moved to Ben’s done list', r.data.tasks?.some((t) => t.id === bug && t.completionNote === 'Fixed and deployed'))

  r = await owner.post(`/tasks/${q4}/status`, { status: 'CANCELLED' })
  check('whoever gave it can cancel', r.status === 200)
  await wait(300)
  check('the assignee hears it was cancelled', (await notes(asha.client)).some((n) => n.kind === 'task.cancelled'))

  // ── Team tasks ───────────────────────────────────────────────────────────
  r = await asha.client.post('/teams', { name: 'Platform', memberIds: [ben.userId] })
  check('a regular member can’t create a team (D38)', r.status === 403)
  r = await owner.post('/teams', { name: 'Platform', memberIds: [asha.userId, ben.userId] })
  const team = r.data.team?.id
  await owner.patch(`/teams/${team}/members/${asha.userId}`, { role: 'LEAD' })
  await owner.del(`/teams/${team}/members/${ownerId}`)
  r = await asha.client.get(`/teams/${team}`)
  check('the owner makes a team with Asha as its lead and Ben in it', !!team && r.data.team?.members.find((m) => m.userId === asha.userId)?.role === 'LEAD')
  r = await owner.post('/tasks', { title: 'Plan the sprint', assigneeUserId: cara.userId, teamId: team })
  check('a team task’s person must be in the team', r.status === 400 && r.data.code === 'NOT_IN_TEAM')
  r = await owner.post('/tasks', { title: 'Plan the sprint', assigneeUserId: ben.userId, teamId: team })
  const sprint = r.data.task?.id
  check('the owner gives Ben a team task', r.status === 201)
  r = await asha.client.get(`/tasks/${sprint}`)
  check('the team’s lead can see it', r.status === 200)
  await ben.client.post(`/tasks/${sprint}/status`, { status: 'DONE' })
  await wait(300)
  check('done: the owner who gave it is told', (await notes(owner)).some((n) => n.kind === 'task.done' && /Plan the sprint/.test(n.title)))
  check('done: the team’s lead is told', (await notes(asha.client)).some((n) => n.kind === 'task.done' && /Plan the sprint/.test(n.title)))

  // ── Another company ──────────────────────────────────────────────────────
  const other = new Client()
  await register(other, 'Otto', 'otto@other-tasks.skedula.test', 'E2E Other Tasks Co')
  r = await other.get(`/tasks/${bug}`)
  check('another company: the task is not found', r.status === 404)
  r = await other.post('/tasks', { title: 'Steal', assigneeUserId: ben.userId })
  check('another company can’t give our people work', r.status === 400 && r.data.code === 'NOT_A_MEMBER')
  r = await other.get('/tasks?view=team')
  check('another company’s lists hold none of ours', (r.data.tasks ?? []).length === 0)

  const failed = results.filter((x) => !x.ok)
  console.log(`\n${results.length - failed.length}/${results.length} passed`)
  if (failed.length) process.exitCode = 1
}

run().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
