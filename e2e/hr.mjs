// HR onboarding end to end against the RUNNING api + real database (docs/15_HR_DATA_MODEL.md):
// company setup → HR adds an employee with a joining link → they join and land in their team →
// HR and the manager are notified. Plus isolation between companies and the rules that guard it.
// Only creates users/orgs on *.skedula.test; `npm run cleanup` removes them.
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
  put(p, b) { return this.req('PUT', p, b) }
  patch(p, b) { return this.req('PATCH', p, b) }
  del(p) { return this.req('DELETE', p) }
}

const register = (c, first, email, org) =>
  c.post('/auth/register', { firstName: first, lastName: 'Test', email, password: 'e2e-pass-1234', organizationName: org, timezone: 'Asia/Kolkata' })
const tokenOf = (url) => url.split('/invite/')[1]
const inDays = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)

const run = async () => {
  // ── A. Company setup ─────────────────────────────────────────────────────
  const owner = new Client()
  let r = await register(owner, 'Shiv', 'shiv@hr.skedula.test', 'E2E HR Co')
  check('owner creates the company', r.status === 201, `status ${r.status}`)
  const orgId = r.data.organizationId

  r = await owner.get('/employees/me')
  check('the owner is the company’s first employee (ACTIVE)', r.status === 200 && r.data.employee.status === 'ACTIVE' && r.data.employee.workEmail === 'shiv@hr.skedula.test')
  const ownerEmp = r.data.employee.id

  r = await owner.get('/company/setup')
  check('setup starts with offices, departments and HR to do', r.status === 200 && r.data.steps.basics && !r.data.steps.locations && !r.data.steps.departments)

  r = await owner.post('/company/locations', { name: 'Bengaluru', city: 'Bengaluru' })
  check('add an office (takes the company timezone)', r.status === 201 && r.data.location.timezone === 'Asia/Kolkata')
  const office = r.data.location.id
  r = await owner.post('/company/departments', { name: 'Engineering' })
  const eng = r.data.department?.id
  r = await owner.post('/company/departments', { name: 'Platform', parentId: eng })
  check('add a department and a sub-department', r.status === 201 && r.data.department.parentId === eng)
  const platform = r.data.department.id
  r = await owner.post('/company/departments', { name: 'engineering' })
  check('department names are unique regardless of case → 409', r.status === 409)
  r = await owner.patch(`/company/departments/${eng}`, { parentId: platform })
  check('a department can’t go inside its own child', r.status === 400 && r.data.code === 'DEPARTMENT_LOOP')
  r = await owner.patch('/company/settings', { leaveYearStartMonth: 4, weekendDays: [0, 6] })
  check('leave year starts in April', r.status === 200 && r.data.organization.leaveYearStartMonth === 4)
  r = await owner.patch('/company/settings', { leaveYearStartMonth: 13 })
  check('an impossible month is refused', r.status === 400)

  r = await owner.post('/teams', { name: 'Dev Team' })
  const devTeam = r.data.team?.id
  check('a team to join', r.status === 201 && !!devTeam)

  // ── B. HR adds an employee ───────────────────────────────────────────────
  r = await owner.get('/employees/next-code')
  check('first suggested employee ID', r.status === 200 && r.data.code === 'EMP-0001')
  const newHire = {
    firstName: 'Riya', lastName: 'Sharma', workEmail: 'riya@hr.skedula.test', employeeCode: 'EMP-0142',
    designation: 'Frontend Engineer', departmentId: platform, managerId: ownerEmp, locationId: office,
    joiningDate: inDays(3), probationEndsOn: inDays(93), teamIds: [devTeam],
  }
  r = await owner.post('/employees', { ...newHire, workEmail: 'riya@gmail.com' })
  check('a work email on another domain is refused', r.status === 400 && r.data.code === 'DOMAIN_MISMATCH')
  r = await owner.post('/employees', { ...newHire, joiningDate: '2027-02-31' })
  check('an impossible joining date is refused', r.status === 400)
  r = await owner.post('/employees', newHire)
  check('HR adds Riya → record INVITED + joining link', r.status === 201 && r.data.employee.status === 'INVITED' && /\/invite\//.test(r.data.url), `status ${r.status}`)
  const riyaEmp = r.data.employee.id
  let riyaToken = tokenOf(r.data.url)
  r = await owner.post('/employees', newHire)
  check('adding the same email again → 409 (resend instead)', r.status === 409)
  r = await owner.post('/employees', { ...newHire, workEmail: 'other@hr.skedula.test', employeeCode: 'emp-0142' })
  check('the same employee ID in another case → 409', r.status === 409 && r.data.code === 'CODE_TAKEN')
  r = await owner.get('/employees/next-code')
  check('the next suggested ID follows the company’s pattern', r.data.code === 'EMP-0143')

  r = await owner.get('/employees')
  const riyaRow = r.data.employees.find((e) => e.id === riyaEmp)
  check('People shows Riya waiting to join, with a pending link', riyaRow?.status === 'INVITED' && riyaRow.invite?.state === 'pending' && r.data.canManage === true)

  // Resend: the old link stops working, the new one carries the same teams.
  const oldToken = riyaToken
  r = await owner.post(`/employees/${riyaEmp}/joining-link`)
  check('a new link can be made', r.status === 201)
  riyaToken = tokenOf(r.data.url)
  r = await new Client().get(`/invitations/preview/${oldToken}`)
  check('the old link no longer works', r.status === 404)

  // ── C. The joining link ──────────────────────────────────────────────────
  const anon = new Client()
  r = await anon.get(`/invitations/preview/${riyaToken}`)
  const e = r.data.employee
  check('the link greets Riya with her job, manager, team and start date',
    r.status === 200 && e?.firstName === 'Riya' && e.designation === 'Frontend Engineer' && e.department === 'Platform' && e.manager === 'Shiv Test' && e.teams.includes('Dev Team') && e.joiningDate === newHire.joiningDate)

  // Someone else can't use Riya's link.
  const gita = new Client()
  await register(gita, 'Gita', 'gita@hr.skedula.test', 'Gita Own')
  r = await gita.post('/invitations/accept', { token: riyaToken })
  check('another account can’t use Riya’s link', r.status === 403 && r.data.code === 'INVITE_EMAIL_MISMATCH')

  const riya = new Client()
  r = await register(riya, 'Riya', 'riya@hr.skedula.test', 'Riya Own')
  check('Riya signs up', r.status === 201)
  r = await riya.post('/invitations/accept', { token: riyaToken })
  check('Riya accepts her joining link → joins the company', r.status === 200 && r.data.organizationId === orgId)

  r = await riya.get('/employees/me')
  const me = r.data
  check('her record is now ACTIVE, linked to her account, with HR’s job details',
    r.status === 200 && me.employee.id === riyaEmp && me.employee.status === 'ACTIVE' && me.employee.employeeCode === 'EMP-0142' && me.employee.manager?.id === ownerEmp && me.employee.department?.name === 'Platform')
  const keys = Object.fromEntries(me.checklist.map((c) => [c.key, c.done]))
  check('first-week checklist: teams done; profile, hours, manager intro and hello to do',
    keys.teams === true && keys.profile === false && keys.workingHours === false && keys.meetManager === false && keys.sayHi === false)
  r = await riya.get('/teams?mine=true')
  check('she landed in Dev Team', r.data.teams?.some((t) => t.id === devTeam))
  r = await riya.post('/invitations/accept', { token: riyaToken })
  check('the link is single-use (opening it again doesn’t join twice)', r.status === 410)

  await new Promise((res) => setTimeout(res, 600))
  r = await owner.get('/notifications')
  check('HR/manager is notified that Riya joined', r.status === 200 && r.data.notifications.some((n) => n.kind === 'employee.joined' && /Riya Sharma joined/.test(n.title)) && r.data.unreadCount > 0)
  r = await owner.post('/notifications/read', {})
  check('marking notifications read', r.status === 200 && r.data.updated >= 1)

  // ── D. Personal details: hers, and HR's to read, nobody else's ───────────
  r = await riya.put('/employees/me/personal', { emergencyContactPhone: '98xxx' })
  check('a half phone number is refused', r.status === 400)
  r = await riya.put('/employees/me/personal', { phone: '+91 98765 43210', emergencyContactName: 'Anil', emergencyContactRelation: 'Father', emergencyContactPhone: '98765 43211', dateOfBirth: '1998-05-02' })
  check('Riya saves her details', r.status === 200 && r.data.personal.dateOfBirth === '1998-05-02')
  r = await riya.get('/employees/me')
  check('the checklist ticks her profile', r.data.checklist.find((c) => c.key === 'profile')?.done === true)
  r = await owner.get(`/employees/${riyaEmp}`)
  check('HR (owner) can read her personal details', r.data.personal?.emergencyContactPhone === '98765 43211')

  // A colleague (plain member) sees job facts only.
  r = await owner.post('/employees', { firstName: 'Kabir', workEmail: 'kabir@hr.skedula.test', joiningDate: inDays(0) })
  const kabirToken = tokenOf(r.data.url)
  const kabir = new Client()
  await register(kabir, 'Kabir', 'kabir@hr.skedula.test', 'Kabir Own')
  await kabir.post('/invitations/accept', { token: kabirToken })
  r = await kabir.get(`/employees/${riyaEmp}`)
  check('a colleague sees Riya’s job, never her personal details', r.status === 200 && r.data.employee.name === 'Riya Sharma' && r.data.personal === undefined)
  r = await kabir.get('/employees')
  check('a colleague doesn’t see joining-link states and can’t manage', r.data.canManage === false && r.data.employees.every((x) => x.invite === undefined))
  r = await kabir.post('/employees', { firstName: 'Nope', workEmail: 'nope@hr.skedula.test', joiningDate: inDays(1) })
  check('a plain member can’t add employees', r.status === 403)

  // ── E. Structure rules ───────────────────────────────────────────────────
  r = await owner.patch(`/employees/${ownerEmp}`, { managerId: riyaEmp })
  check('no reporting loops (Shiv can’t report to his own report)', r.status === 400 && r.data.code === 'MANAGER_LOOP')
  r = await owner.patch(`/employees/${riyaEmp}`, { designation: 'Senior Frontend Engineer' })
  check('HR edits her designation', r.status === 200 && r.data.employee.designation === 'Senior Frontend Engineer')
  r = await owner.del(`/company/departments/${platform}`)
  check('a department with people can’t be deleted', r.status === 409)

  // Cancel an invite: the link dies, the record stays.
  r = await owner.post('/employees', { firstName: 'Zara', workEmail: 'zara@hr.skedula.test', joiningDate: inDays(10) })
  const zaraEmp = r.data.employee.id
  const zaraToken = tokenOf(r.data.url)
  r = await owner.del(`/employees/${zaraEmp}/joining-link`)
  check('HR cancels Zara’s invite', r.status === 200)
  r = await new Client().get(`/invitations/preview/${zaraToken}`)
  check('the cancelled link no longer works', r.status === 404)
  r = await owner.get('/employees')
  check('Zara’s record stays, marked cancelled', r.data.employees.find((x) => x.id === zaraEmp)?.invite?.state === 'cancelled')

  // ── G. Company join link: one link for a whole batch (D37) ───────────────
  r = await kabir.post('/employees/join-links', { label: 'Nope' })
  check('join link: a plain member can’t make one', r.status === 403)
  r = await owner.post('/employees/join-links', { label: 'Too long', expiresInDays: 7 })
  check('join link: it can’t work longer than 3 days', r.status === 400)
  r = await owner.post('/employees/join-links', { label: 'Engineering — Jan batch', maxUses: 2 })
  check('join link: HR makes one for a batch (max 2 people)', r.status === 201 && /\/invite\//.test(r.data.url))
  const batchToken = tokenOf(r.data.url)
  const batchLinkId = r.data.link.id
  r = await new Client().get(`/invitations/preview/${batchToken}`)
  check('join link: the page names the link', r.status === 200 && r.data.joinLink?.label === 'Engineering — Jan batch' && r.data.employee === null)

  const outsider = new Client()
  await register(outsider, 'Mo', 'mo@outside-hr.skedula.test', 'Mo Own')
  r = await outsider.post('/invitations/accept', { token: batchToken })
  check('join link: someone outside the company domain can’t use it, even forwarded', r.status === 403 && r.data.code === 'INVITE_DOMAIN_MISMATCH')

  const rohan = new Client()
  await register(rohan, 'Rohan', 'rohan@hr.skedula.test', 'Rohan Own')
  r = await rohan.post('/invitations/accept', { token: batchToken })
  check('join link: Rohan joins with it', r.status === 200 && r.data.organizationId === orgId)
  r = await rohan.get('/employees/me')
  check('join link: he may fill in his own job details', r.data.canEditJob === true && r.data.employee.needsReview === true)
  r = await rohan.put('/employees/me/job', { employeeCode: 'emp-0142', designation: 'Backend Engineer' })
  check('join link: an employee ID already taken is refused', r.status === 409 && r.data.code === 'CODE_TAKEN')
  r = await rohan.put('/employees/me/job', { employeeCode: 'EMP-0200', designation: 'Backend Engineer', departmentId: platform, managerId: ownerEmp, teamIds: [devTeam] })
  check('join link: he adds his ID, role, department, manager and team', r.status === 200 && r.data.employee.designation === 'Backend Engineer' && r.data.employee.manager?.id === ownerEmp)
  r = await rohan.get('/teams?mine=true')
  check('join link: picking a team put him in it', r.data.teams?.some((t) => t.id === devTeam))
  await new Promise((res) => setTimeout(res, 500))
  r = await owner.get('/notifications')
  check('join link: HR is told to review him', r.data.notifications.some((n) => /Rohan Test joined via “Engineering — Jan batch”/.test(n.title)))
  r = await owner.get('/employees?needsReview=true')
  const rohanRow = r.data.employees.find((x) => x.workEmail === 'rohan@hr.skedula.test')
  check('join link: People lists him under Needs review', !!rohanRow && rohanRow.joinedViaLink === 'Engineering — Jan batch')
  r = await owner.get('/employees/join-links')
  check('join link: the link shows 1 joined, 1 to review', r.data.links.some((l) => l.id === batchLinkId && l.useCount === 1 && l.waitingForReview === 1))

  const sana = new Client()
  await register(sana, 'Sana', 'sana@hr.skedula.test', 'Sana Own')
  r = await sana.post('/invitations/accept', { token: batchToken })
  check('join link: the second person takes the last seat', r.status === 200)
  const tara = new Client()
  await register(tara, 'Tara', 'tara@hr.skedula.test', 'Tara Own')
  r = await tara.post('/invitations/accept', { token: batchToken })
  check('join link: once full, nobody else gets in', r.status === 410)

  r = await owner.patch(`/employees/${rohanRow.id}`, { designation: 'Senior Backend Engineer' })
  r = await owner.post(`/employees/${rohanRow.id}/review`)
  check('join link: HR corrects and confirms his details', r.status === 200)
  r = await rohan.put('/employees/me/job', { designation: 'CTO' })
  check('join link: after review only HR changes job details', r.status === 403 && r.data.code === 'HR_OWNS_JOB')
  r = await owner.del(`/employees/join-links/${batchLinkId}`)
  check('join link: HR stops the link', r.status === 200)
  r = await new Client().get(`/invitations/preview/${batchToken}`)
  check('join link: a stopped link no longer works', r.status === 404)

  // ── F. Another company sees none of it ───────────────────────────────────
  const other = new Client()
  await register(other, 'Otto', 'otto@other-hr.skedula.test', 'E2E Other HR Co')
  r = await other.get(`/employees/${riyaEmp}`)
  check('another company: Riya reads as not found (404)', r.status === 404)
  r = await other.get('/employees')
  check('another company’s directory has none of our people', r.data.employees.every((x) => !/hr\.skedula\.test$/.test(x.workEmail) || /other-hr/.test(x.workEmail)))
  r = await other.post('/employees', { firstName: 'Mole', workEmail: 'mole@other-hr.skedula.test', joiningDate: inDays(1), managerId: riyaEmp, teamIds: [devTeam] })
  check('another company can’t use our manager or team ids', r.status === 400)
  r = await other.patch(`/company/departments/${eng}`, { name: 'Hacked' })
  check('another company can’t edit our departments', r.status === 404)
  r = await other.get('/notifications')
  check('another company’s bell is its own', r.data.notifications.every((n) => !/Riya/.test(n.title)))

  const failed = results.filter((x) => !x.ok)
  console.log(`\n${results.length - failed.length}/${results.length} passed`)
  if (failed.length) process.exitCode = 1
}

run().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
