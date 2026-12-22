// Leave end to end against the RUNNING api + real database (docs/18_LEAVE.md): each company's own
// leave types and rules — monthly/quarterly/yearly credits, carry-forward, probation, the sandwich
// rule (also across two requests), per-month limits, holidays, half days, approval, cancelling,
// HR adjustments, and another company seeing none of it. Only *.skedula.test.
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
  put(p, b = {}) { return this.req('PUT', p, b) }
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

// Dates are worked out from today, so the suite passes whenever it runs.
const day = (d) => d.toISOString().slice(0, 10)
const addDays = (s, n) => day(new Date(Date.parse(`${s}T00:00:00Z`) + n * 86_400_000))
const today = day(new Date())
const nextDow = (from, dow) => { let d = addDays(from, 1); while (new Date(`${d}T00:00:00Z`).getUTCDay() !== dow) d = addDays(d, 1); return d }
// The leave year started ~5 months ago, so the next weeks are in the same leave year.
const nowMonth = new Date().getUTCMonth() + 1
const startMonth = ((nowMonth - 6 + 12) % 12) + 1
const yearStartYear = startMonth <= nowMonth ? new Date().getUTCFullYear() : new Date().getUTCFullYear() - 1
const leaveYearStart = `${yearStartYear}-${String(startMonth).padStart(2, '0')}-01`
const joinedLongAgo = `${yearStartYear - 1}-${String(startMonth).padStart(2, '0')}-01`

// A fresh domain per run, so the suite can be re-run without a cleanup.
const RUN = Date.now().toString(36)
const D = `leave${RUN}.skedula.test`

const run = async () => {
  // ── Setup: a company, Ben manages Asha, Cara is unrelated ────────────────
  const owner = new Client()
  let r = await register(owner, 'Shiv', `shiv@${D}`, 'E2E Leave Co')
  check('owner creates the company', r.status === 201)
  r = await owner.patch('/company/settings', { leaveYearStartMonth: startMonth, weekendDays: [0, 6] })
  check('leave year and weekend set', r.status === 200)

  // ── The real joining date and work anniversaries (D41) ───────────────────
  r = await owner.get('/employees/me')
  check('the owner’s auto-made record asks for the real joining date', r.data.employee?.joiningDateConfirmed === false)
  const tz = (await owner.get('/auth/me')).data.organization.timezone
  const orgToday = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date())
  const twoYearsAgo = `${Number(orgToday.slice(0, 4)) - 2}${orgToday.slice(4)}`
  r = await owner.put('/employees/me/joining-date', { joiningDate: addDays(orgToday, 3) })
  check('a joining date in the future is refused', r.status === 400)
  r = await owner.put('/employees/me/joining-date', { joiningDate: twoYearsAgo.endsWith('02-29') ? `${twoYearsAgo.slice(0, 8)}28` : twoYearsAgo })
  check('the owner confirms their first day', r.status === 200 && r.data.employee.joiningDateConfirmed === true)
  r = await owner.get('/auth/me')
  check('on the anniversary, /auth/me says so (for the app and Pimon)', r.data.workAnniversary?.years === 2, JSON.stringify(r.data.workAnniversary))
  r = await owner.put('/employees/me/joining-date', { joiningDate: '2020-01-01' })
  check('…and only HR changes it after that', r.status === 403)
  const asha = await joinCompany(owner, 'Asha', `asha@${D}`)
  const ben = await joinCompany(owner, 'Ben', `ben@${D}`)
  const cara = await joinCompany(owner, 'Cara', `cara@${D}`)
  const emps = (await owner.get('/employees')).data.employees
  const empOf = (userId) => emps.find((e) => e.userId === userId).id
  const ashaEmp = empOf(asha.userId), benEmp = empOf(ben.userId)
  r = await owner.patch(`/employees/${ashaEmp}`, { joiningDate: joinedLongAgo, managerId: benEmp })
  check('Asha joined a year ago and reports to Ben', r.status === 200, `status ${r.status} ${JSON.stringify(r.data).slice(0, 120)}`)
  r = await owner.patch(`/employees/${benEmp}`, { joiningDate: joinedLongAgo, probationEndsOn: addDays(today, 60) })
  check('Ben is on probation for two more months', r.status === 200)

  // ── Leave types: each company sets its own rules ─────────────────────────
  r = await asha.client.post('/leave/types', { name: 'Free days', code: 'FD', annualAllowance: 99 })
  check('a member can’t make leave rules', r.status === 403)
  r = await owner.post('/leave/types', { name: 'Casual leave', code: 'cl', annualAllowance: 12, accrual: 'MONTHLY', allowedDuringProbation: false, limitDays: 2, limitPeriod: 'MONTH' })
  check('HR adds Casual leave: 1 a month, not on probation, at most 2 a month', r.status === 201 && r.data.leaveType.code === 'CL', `status ${r.status} ${JSON.stringify(r.data).slice(0, 160)}`)
  const CL = r.data.leaveType?.id
  r = await owner.post('/leave/types', { name: 'Sick leave', code: 'SL', annualAllowance: 6, accrual: 'YEARLY_UPFRONT', requiresApproval: false })
  check('Sick leave: 6 a year up front, no approval needed', r.status === 201)
  const SL = r.data.leaveType?.id
  r = await owner.post('/leave/types', { name: 'Earned leave', code: 'EL', annualAllowance: 15, accrual: 'QUARTERLY', sandwich: true, carryForwardMax: 5 })
  check('Earned leave: 15 a year by quarter, sandwich rule, carry 5', r.status === 201)
  const EL = r.data.leaveType?.id
  r = await owner.post('/leave/types', { name: 'Loss of pay', code: 'LOP', isPaid: false, unlimited: true })
  check('Loss of pay: unpaid, no balance', r.status === 201)
  const LOP = r.data.leaveType?.id
  r = await owner.post('/leave/types', { name: 'Casual again', code: 'Cl', annualAllowance: 1 })
  check('a code is used once (any case)', r.status === 409)
  r = await owner.post('/leave/types', { name: 'Half rule', code: 'HR1', annualAllowance: 4, limitDays: 2 })
  check('a limit needs its period', r.status === 400)

  // ── Balances ────────────────────────────────────────────────────────────
  r = await asha.client.get('/leave/balances')
  const first = r.data.balances ?? []
  const bal = (id) => first.find((b) => b.leaveType.id === id)
  const monthsSoFar = r.data.leaveYear ? Math.round((Date.parse(today) - Date.parse(r.data.leaveYear.start)) / (30.44 * 86_400_000) + 0.5) : -1
  check('the leave year is the company’s', r.data.leaveYear?.start === leaveYearStart, JSON.stringify(r.data.leaveYear))
  check('Casual is credited month by month', bal(CL)?.credited >= monthsSoFar - 1 && bal(CL)?.credited <= monthsSoFar + 1 && bal(CL)?.nextCredit?.days === 1, `credited ${bal(CL)?.credited}, months ${monthsSoFar}`)
  check('Sick is all there up front', bal(SL)?.credited === 6 && bal(SL)?.available === 6)
  check('Earned carried 5 from last year (the rest expired)', bal(EL)?.carriedForward === 5, JSON.stringify(bal(EL)))
  r = await asha.client.get(`/leave/ledger?leaveTypeId=${EL}`)
  check('every balance can be explained line by line', (r.data.entries ?? []).some((e) => e.kind === 'CARRY_FORWARD' && e.days === 5))
  r = await asha.client.get('/leave/balances')
  const again = r.data.balances?.find((b) => b.leaveType.id === EL)
  check('reading twice credits nothing twice', again?.credited === bal(EL)?.credited && again?.carriedForward === 5)
  r = await cara.client.get(`/leave/balances?employeeId=${ashaEmp}`)
  check('a colleague can’t see Asha’s balance', r.status === 404)
  r = await ben.client.get(`/leave/balances?employeeId=${ashaEmp}`)
  check('her manager can', r.status === 200)

  // ── Counting days ───────────────────────────────────────────────────────
  const fri = nextDow(addDays(today, 7), 5)
  const mon = addDays(fri, 3)
  const quote = (c, body) => c.post('/leave/quote', body)
  r = await quote(asha.client, { leaveTypeId: CL, startDate: fri, endDate: mon })
  check('Fri–Mon of Casual is 2 days (no sandwich rule)', r.data.quote?.days === 2 && r.data.quote?.sandwichDays === 0, JSON.stringify(r.data).slice(0, 160))
  r = await quote(asha.client, { leaveTypeId: EL, startDate: fri, endDate: mon })
  check('Fri–Mon of Earned is 4 days (sandwich: the weekend counts)', r.data.quote?.days === 4 && r.data.quote?.sandwichDays === 2)
  r = await quote(asha.client, { leaveTypeId: CL, startDate: fri, endDate: fri, startHalf: true })
  check('a half day is 0.5', r.data.quote?.days === 0.5)
  r = await quote(asha.client, { leaveTypeId: CL, startDate: addDays(fri, 1), endDate: addDays(fri, 2) })
  check('a weekend alone needs no leave', r.status === 400 && /already off/.test(r.data.message))
  const tue = addDays(mon, 1), wed = addDays(mon, 2), thu = addDays(mon, 3)
  r = await owner.post('/company/holidays', { name: 'E2E Founders Day', date: wed })
  check('HR adds a holiday', r.status === 201)
  r = await quote(asha.client, { leaveTypeId: SL, startDate: tue, endDate: thu })
  check('the holiday isn’t counted (Tue–Thu = 2 days)', r.data.quote?.days === 2 && r.data.quote?.offDays?.some((o) => o.why === 'E2E Founders Day'))

  // ── Rules ───────────────────────────────────────────────────────────────
  r = await quote(ben.client, { leaveTypeId: CL, startDate: fri, endDate: fri })
  check('no Casual leave on probation', r.data.quote?.problems?.some((p) => /probation/.test(p)))
  r = await quote(ben.client, { leaveTypeId: SL, startDate: fri, endDate: fri })
  check('…but Sick leave is fine', r.data.quote?.problems?.length === 0)
  r = await quote(asha.client, { leaveTypeId: SL, startDate: fri, endDate: addDays(fri, 13) })
  check('not more Sick leave than she has', r.data.quote?.problems?.some((p) => /Not enough Sick leave/.test(p)))

  // ── Apply, approve, the sandwich across two requests ────────────────────
  r = await asha.client.post('/leave/requests', { leaveTypeId: EL, startDate: fri, endDate: fri, reason: 'Family visit' })
  check('Asha applies for Earned leave on Friday', r.status === 201 && r.data.request.status === 'PENDING' && r.data.request.approver === 'Ben Test', `status ${r.status} ${JSON.stringify(r.data).slice(0, 160)}`)
  const friReq = r.data.request?.id
  r = await asha.client.post('/leave/requests', { leaveTypeId: EL, startDate: mon, endDate: mon })
  check('then Monday: the weekend between is sandwiched (3 days)', r.status === 201 && r.data.request.days === 3 && r.data.request.sandwichDays === 2, JSON.stringify(r.data).slice(0, 160))
  const monReq = r.data.request?.id
  r = await asha.client.post('/leave/requests', { leaveTypeId: CL, startDate: fri, endDate: fri })
  check('no two leaves on one day', r.status === 400 && /already have leave/.test(r.data.message))
  await wait(300)
  check('Ben is asked', (await notes(ben.client)).some((n) => n.kind === 'leave.requested' && n.entityId === friReq))
  r = await ben.client.get('/leave/requests?view=approvals')
  check('it waits in Ben’s approvals', r.data.requests?.some((x) => x.id === friReq && x.canDecide) && r.data.approvalsWaiting >= 2)
  r = await asha.client.post(`/leave/requests/${friReq}/decision`, { approve: true })
  check('nobody approves their own leave', r.status === 403 || r.status === 404)
  r = await cara.client.post(`/leave/requests/${friReq}/decision`, { approve: true })
  check('a colleague can’t see it', r.status === 404)
  r = await ben.client.post(`/leave/requests/${friReq}/decision`, { approve: true, note: 'Enjoy' })
  check('Ben approves', r.status === 200 && r.data.request.status === 'APPROVED')
  r = await ben.client.post(`/leave/requests/${friReq}/decision`, { approve: false })
  check('a decision is made once', r.status === 409)
  await wait(300)
  check('Asha hears back', (await notes(asha.client)).some((n) => n.kind === 'leave.decided' && n.entityId === friReq))
  r = await asha.client.get('/leave/balances')
  const el = r.data.balances.find((b) => b.leaveType.id === EL)
  check('approved days are used; Monday’s are pending', el.used === 1 && el.pending === 3, JSON.stringify(el))
  r = await asha.client.post(`/leave/requests/${friReq}/cancel`)
  check('she cancels before it starts', r.status === 200 && r.data.request.status === 'CANCELLED', `${r.status} ${JSON.stringify(r.data).slice(0, 200)}`)
  r = await asha.client.get('/leave/balances')
  check('…and gets the day back', r.data.balances.find((b) => b.leaveType.id === EL).used === 0)
  r = await ben.client.post(`/leave/requests/${monReq}/decision`, { approve: false, note: 'Busy week' })
  check('Ben turns down Monday', r.status === 200 && r.data.request.status === 'REJECTED')

  // ── Per-month limit, no-approval types, unlimited types ─────────────────
  const nextMonth1 = (() => { const d = new Date(`${today}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + 1, 1); return day(d) })()
  const firstWorking = (from) => { let d = from; while ([0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay())) d = addDays(d, 1); return d }
  const a1 = firstWorking(addDays(nextMonth1, 7)), a2 = firstWorking(addDays(a1, 1)), a3 = firstWorking(addDays(a2, 1))
  r = await asha.client.post('/leave/requests', { leaveTypeId: CL, startDate: a1, endDate: a1 })
  const r2 = await asha.client.post('/leave/requests', { leaveTypeId: CL, startDate: a2, endDate: a2 })
  check('two Casual days in a month', r.status === 201 && r2.status === 201, `${r.status} ${r2.status} ${JSON.stringify(r.data).slice(0, 120)}`)
  r = await asha.client.post('/leave/requests', { leaveTypeId: CL, startDate: a3, endDate: a3 })
  check('a third in the same month is refused', r.status === 400 && /at most 2 days a month/.test(r.data.message), r.data.message)
  r = await asha.client.post('/leave/requests', { leaveTypeId: SL, startDate: addDays(a3, 7), endDate: addDays(a3, 7) })
  check('Sick leave is approved straight away', r.status === 201 && r.data.request.status === 'APPROVED')
  r = await asha.client.post('/leave/requests', { leaveTypeId: LOP, startDate: firstWorking(addDays(a3, 14)), endDate: firstWorking(addDays(a3, 14)) })
  check('Loss of pay needs no balance', r.status === 201)

  // ── Pimon's card (leave.apply): the same rules, checked on the card and on Confirm ──
  const conv = crypto.randomUUID()
  const cardDay = firstWorking(addDays(a3, 21))
  r = await asha.client.post('/approvals', { action: 'leave.apply', conversationId: conv, payload: { leaveTypeId: SL, startDate: cardDay, endDate: cardDay } })
  const card = r.data.approval
  check('Pimon’s leave card says what it will book', r.status === 201 && /Apply for 1 day of Sick leave/.test(card?.summary ?? '') && card.details.some((d) => /Approved straight away/.test(d)), `${r.status} ${JSON.stringify(r.data).slice(0, 300)}`)
  r = await asha.client.post('/approvals', { action: 'leave.apply', conversationId: conv, payload: { leaveTypeId: CL, startDate: cardDay, endDate: addDays(cardDay, 40) } })
  check('a card that breaks a company rule is refused with the reason', r.status === 400 && r.data.message, `${r.status} ${r.data.message}`)
  r = await asha.client.post(`/approvals/${card?.id}/approve`, {})
  check('confirming books it', r.status === 200 && r.data.approval.status === 'APPROVED' && /Sick leave booked/.test(r.data.approval.resultText ?? ''), `${r.status} ${JSON.stringify(r.data).slice(0, 300)}`)
  r = await asha.client.get('/leave/requests')
  check('…and it is in her leave once', (r.data.requests ?? []).filter((x) => x.startDate === cardDay && x.leaveType.id === SL).length === 1)

  // ── HR adjustments and company isolation ────────────────────────────────
  r = await asha.client.post('/leave/adjustments', { employeeId: ashaEmp, leaveTypeId: CL, days: 5, note: 'please' })
  check('a member can’t change balances', r.status === 403)
  r = await owner.post('/leave/adjustments', { employeeId: ashaEmp, leaveTypeId: CL, days: 1, note: 'Comp-off for the launch weekend' })
  check('HR adds a comp-off day', r.status === 201 && r.data.balances.find((b) => b.leaveType.id === CL).credited === bal(CL).credited + 1, `${r.status} ${JSON.stringify(r.data).slice(0, 300)}`)
  r = await asha.client.get('/leave/requests?view=all')
  check('a member doesn’t see everyone’s leave', r.status === 403)
  r = await owner.get('/leave/requests?view=all')
  check('HR sees everyone’s', (r.data.requests ?? []).length >= 5)
  const other = new Client()
  await register(other, 'Olga', `olga@other${RUN}.skedula.test`, 'E2E Leave Other')
  r = await other.get('/leave/requests?view=all')
  check('another company sees none of it', r.status === 200 && r.data.requests.length === 0)
  r = await other.post(`/leave/requests/${monReq}/cancel`)
  check('…and can’t touch it', r.status === 404)
  r = await other.post('/leave/quote', { leaveTypeId: CL, startDate: fri, endDate: fri })
  check('…or use its leave types', r.status === 404)

  const failed = results.filter((x) => !x.ok)
  console.log(`\n${results.length - failed.length}/${results.length} passed`)
  if (failed.length) process.exitCode = 1
}

run().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
