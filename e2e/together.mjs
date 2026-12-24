// Working together, end to end against the RUNNING stack: conflicts and urgent meetings (D45),
// calls from a chat (D46) and @Pimon in team chat (D47). Three parts, each with its own company,
// run at the same time: `node together.mjs` or one of `node together.mjs conflicts|calls|pimon|ui`.
// Needs the local LiveKit; `pimon` and `ui` also need ai-service and its model. Only *.skedula.test.
import { io } from 'socket.io-client'

const ORIGIN = 'http://localhost:4050'
const API = `${ORIGIN}/api/app`
const WEB = 'http://localhost:4051'
const TZ = 'Asia/Kolkata'
const RUN = Date.now().toString(36)
const results = []
const checker = (part) => (name, ok, detail = '') => {
  results.push({ name: `[${part}] ${name}`, ok: !!ok })
  console.log(`${ok ? 'PASS' : 'FAIL'}  [${part}] ${name}${!ok && detail ? `  — ${detail}` : ''}`)
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, ms = 10_000, every = 250) => {
  const end = Date.now() + ms
  for (;;) {
    const value = await fn()
    if (value || Date.now() > end) return value
    await wait(every)
  }
}
const short = (v, n = 260) => (typeof v === 'string' ? v : JSON.stringify(v) ?? '').replace(/\s+/g, ' ').slice(0, n)

class Client {
  constructor() { this.cookies = {}; this.events = [] }
  store(res) {
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const [pair] = c.split(';'); const i = pair.indexOf('=')
      const k = pair.slice(0, i), v = pair.slice(i + 1)
      if (/Expires=Thu, 01 Jan 1970/i.test(c) || v === '') delete this.cookies[k]; else this.cookies[k] = v
    }
  }
  header() { return Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join('; ') }
  async send(method, path, body, headers = {}) {
    if (!this.cookies['XSRF-TOKEN']) this.store(await fetch(`${API}/auth/config`, { headers: { Cookie: this.header() } }))
    const res = await fetch(`${API}${path}`, { method, headers: { Cookie: this.header(), ...(method === 'GET' ? {} : { 'X-XSRF-TOKEN': decodeURIComponent(this.cookies['XSRF-TOKEN'] ?? '') }), ...headers }, body, redirect: 'manual' })
    this.store(res)
    const text = await res.text()
    let data; try { data = JSON.parse(text) } catch { data = text }
    return { status: res.status, data }
  }
  get(p) { return this.send('GET', p) }
  post(p, b = {}) { return this.send('POST', p, JSON.stringify(b), { 'Content-Type': 'application/json' }) }
  put(p, b = {}) { return this.send('PUT', p, JSON.stringify(b), { 'Content-Type': 'application/json' }) }
  del(p) { return this.send('DELETE', p) }
  upload(p, name, text) { const f = new FormData(); f.append('file', new Blob([text]), name); return this.send('POST', p, f) }
  /** Live events, as the web app gets them. */
  async listen() {
    this.socket = io(ORIGIN, { transports: ['websocket'], extraHeaders: { Cookie: this.header(), Origin: WEB }, reconnection: false })
    this.socket.onAny((event, payload) => this.events.push({ event, payload }))
    await new Promise((resolve, reject) => { this.socket.once('connect', resolve); this.socket.once('connect_error', reject) })
  }
  heard(event, test = () => true, ms = 5000) { return until(() => this.events.find((e) => e.event === event && test(e.payload)), ms, 100) }
}

const register = (c, first, email, org) => c.post('/auth/register', { firstName: first, lastName: 'Test', email, password: 'e2e-pass-1234', organizationName: org, timezone: TZ })

/** A company of its own: Mira (owner), Kabir, Lena, and Noor who isn't in the team. */
const company = async (part) => {
  const domain = `${part}${RUN}.skedula.test`
  const owner = new Client()
  const r = await register(owner, 'Mira', `mira@${domain}`, `E2E ${part}`)
  if (r.status !== 201) throw new Error(`register: ${r.status} ${short(r.data)}`)
  owner.id = (await owner.get('/auth/me')).data.user.id
  const join = async (first) => {
    const c = new Client()
    const email = `${first.toLowerCase()}@${domain}`
    await register(c, first, email, `${first} Own`)
    const token = (await owner.post('/invitations', { email })).data.url.split('/invite/')[1]
    const { data } = await c.post('/invitations/accept', { token })
    await c.post('/auth/switch-organization', { organizationId: data.organizationId })
    c.id = (await c.get('/auth/me')).data.user.id
    return c
  }
  const [kabir, lena, noor] = await Promise.all(['Kabir', 'Lena', 'Noor'].map(join))
  const { data } = await owner.post('/teams', { name: 'Launch' })
  const teamId = data.team?.id ?? data.id
  await owner.post(`/teams/${teamId}/members`, { userIds: [kabir.id, lena.id] })
  const chat = (await owner.get('/chat/conversations')).data.conversations.find((c) => c.kind === 'TEAM')
  if (!chat) throw new Error('no team channel')
  const outsider = new Client()
  await register(outsider, 'Otto', `otto@other${domain}`, 'E2E Other')
  return { owner, kabir, lena, noor, outsider, chat: chat.id, teamId }
}

const local = (d) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map((x) => [x.type, x.value]))
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` }
}
/** A working day at least two days ahead, so suggestions never run into "now". */
const workday = (() => {
  const d = new Date(Date.now() + 2 * 86_400_000)
  while ([0, 6].includes(d.getUTCDay())) d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
})()
/** Now until `mins` later, kept inside one local day. */
const nowFor = (mins) => {
  const start = new Date(Date.now() - 60_000)
  const end = new Date(start.getTime() + mins * 60_000)
  const a = local(start), b = local(end)
  return { date: a.date, start: a.time, end: a.date === b.date ? b.time : '23:59' }
}
const bell = async (c, kind) => (await c.get('/notifications')).data.notifications?.filter((n) => n.kind === kind) ?? []
const messages = async (c, chat) => (await c.get(`/chat/conversations/${chat}/messages?limit=50`)).data.messages ?? []

// ─── Conflicts (D45) ─────────────────────────────────────────────────────────

async function conflicts() {
  const check = checker('conflicts')
  const { owner, kabir, lena, outsider } = await company('conf')
  await kabir.post('/calendar/entries', { kind: 'BUSY', title: 'Kabir secret interview', date: workday, start: '11:00', end: '12:00' })
  const ask = { date: workday, start: '11:30', end: '12:00', attendeeIds: [kabir.id, lena.id] }

  const found = await Promise.all([owner.get('/people/resolve?names=Kabir%20Test'), owner.get('/members?q=lena%20test')])
  check('a colleague is found by their full name', found[0].data.results?.[0]?.match === 'exact' && found[1].data.members?.length === 1, short(found.map((f) => f.data)))

  let r = await owner.post('/calendar/conflicts', ask)
  const person = (id, d = r.data) => d.people?.find((p) => p.userId === id)
  check('choosing a time shows who is busy, and when', r.status === 200 && person(kabir.id)?.state === 'busy' && person(kabir.id).busy.length === 1 && person(lena.id)?.state !== 'busy', short(r.data))
  check('it never says what they are busy with', !/secret|interview/i.test(JSON.stringify(r.data)))
  check('it offers times everyone can make', r.data.suggestions?.length > 0)
  const s = r.data.suggestions?.[0]
  if (s) {
    const a = local(new Date(s.start)), b = local(new Date(s.end))
    const again = await owner.post('/calendar/conflicts', { date: a.date, start: a.time, end: b.time, attendeeIds: ask.attendeeIds })
    check('a suggested time really has no conflict', again.data.people?.every((p) => !['busy', 'away'].includes(p.state)), short(again.data))
  }
  r = await outsider.post('/calendar/conflicts', ask)
  check('another company can’t look at these people', r.status >= 400 || !r.data.people?.some((p) => [kabir.id, lena.id].includes(p.userId)), short(r.data))

  const meeting = { kind: 'MEETING', title: 'Planning', date: workday, start: '11:30', end: '12:00', attendeeIds: [kabir.id, lena.id] }
  r = await owner.post('/calendar/entries', meeting)
  check('saving over someone’s plans is stopped (409) with who, and better times', r.status === 409 && r.data.code === 'CONFLICT' && /Kabir/.test(r.data.message) && r.data.conflicts?.length === 1 && r.data.suggestions?.length > 0, `${r.status} ${short(r.data)}`)
  r = await owner.post('/calendar/entries', { ...meeting, acceptedConflicts: [lena.id] })
  check('accepting a different person’s conflict isn’t enough', r.status === 409, `${r.status}`)
  r = await owner.post('/calendar/entries', { ...meeting, acceptedConflicts: [kabir.id] })
  const id = r.data.event?.skedula?.id
  check('“Invite anyway” saves it', r.status === 201 && id, `${r.status} ${short(r.data)}`)
  r = await owner.post('/calendar/conflicts', { ...ask, excludeId: id })
  check('a meeting being changed doesn’t clash with itself', person(owner.id)?.state !== 'busy' && person(lena.id)?.state !== 'busy', short(r.data))
  r = await owner.put(`/calendar/entries/${id}`, { ...meeting, title: 'Planning (renamed)', acceptedConflicts: [kabir.id] })
  check('renaming it doesn’t complain about itself', r.status === 200, `${r.status} ${short(r.data)}`)
  r = await lena.post('/calendar/entries', { kind: 'MEETING', title: 'Other thing', date: workday, start: '11:45', end: '12:15', attendeeIds: [] })
  check('your own double booking is caught too', r.status === 409 && r.data.conflicts?.[0]?.isYou === true, `${r.status} ${short(r.data)}`)

  r = await owner.post('/calendar/entries', { ...meeting, title: 'Production is down', start: '11:00', end: '11:30', urgent: true })
  check('an urgent meeting goes over other plans', r.status === 201, `${r.status} ${short(r.data)}`)
  const told = await until(async () => (await bell(kabir, 'meeting.urgent'))[0], 8000)
  check('and everyone is told it’s urgent', !!told && /urgent/i.test(told.title), short(told))
}

// ─── Calls (D46) ─────────────────────────────────────────────────────────────

async function calls() {
  const check = checker('calls')
  const { owner, kabir, lena, noor, outsider, chat } = await company('call')
  await Promise.all([owner, kabir, lena, noor].map((c) => c.listen()))
  try {
    await lena.post('/calendar/entries', { kind: 'BUSY', title: 'Doctor', ...nowFor(45) })
    let r = await noor.post(`/chat/conversations/${chat}/call`)
    check('someone not in the chat can’t call it', r.status === 404, `${r.status}`)
    r = await outsider.post(`/chat/conversations/${chat}/call`)
    check('nor another company', r.status === 404, `${r.status}`)

    r = await owner.post(`/chat/conversations/${chat}/call`)
    const id = r.data.call?.meetingId
    check('calling a chat starts a call', r.status === 201 && id && r.data.call.created, `${r.status} ${short(r.data)}`)
    check('it rings the free person and says who is busy', r.data.call?.ringing.map((p) => p.userId).join() === kabir.id && r.data.call.notRung[0]?.userId === lena.id && r.data.call.notRung[0].state === 'busy', short(r.data))
    const mine = (p) => p.call?.id === id
    const rang = await kabir.heard('call:ringing', mine)
    check('the free person’s screen rings, with who is calling', rang?.payload.from.userId === owner.id, short(rang))
    check('the busy one’s doesn’t, nor anyone outside the chat', !(await lena.heard('call:ringing', mine, 1200)) && !noor.events.some((e) => e.event === 'call:ringing'))
    check('the busy one still finds it in the bell', (await bell(lena, 'call.incoming')).some((n) => /busy/i.test(n.body)))
    let card = (await messages(kabir, chat)).find((m) => m.call?.id === id)
    check('the chat shows a call card', card?.kind === 'CALL' && card.call.instant === true, short(card))

    r = await kabir.post(`/chat/conversations/${chat}/call`)
    check('calling again joins the same call', r.status === 200 && r.data.call?.meetingId === id && !r.data.call.created, `${r.status} ${short(r.data)}`)
    r = await owner.post(`/chat/conversations/${chat}/call`, { urgent: true })
    const urgentRing = await lena.heard('call:ringing', (p) => mine(p) && p.call.urgent)
    check('making it urgent rings the busy person too', r.status === 200 && !!urgentRing, short(r.data))

    r = await kabir.post(`/meetings/${id}/join`)
    check('answering gives a ticket to its room', r.status === 200 && r.data.token, `${r.status} ${short(r.data, 120)}`)
    r = await noor.post(`/meetings/${id}/join`)
    check('nobody else gets one', r.status === 404, `${r.status}`)

    r = await kabir.post(`/meetings/${id}/end`)
    const ended = await owner.post(`/meetings/${id}/end`)
    check('the caller can end it for everyone', ended.status === 200, `${ended.status} ${short(ended.data)}`)
    check('ringing stops everywhere', !!(await lena.heard('meeting:changed', (p) => p.id === id && p.status === 'ENDED')), short(lena.events.map((e) => e.event)))
    card = await until(async () => (await messages(kabir, chat)).find((m) => m.call?.id === id && m.call.status === 'ENDED'), 8000)
    check('its card says it ended', !!card)
    r = await kabir.post(`/chat/conversations/${chat}/call`)
    check('calling after that is a new call', r.status === 201 && r.data.call?.meetingId !== id, `${r.status}`)
    await kabir.post(`/meetings/${r.data.call?.meetingId}/end`)

    // Planned from the chat: a card with the time, no ringing.
    r = await owner.post('/calendar/entries', { kind: 'MEETING', title: 'Weekly', date: workday, start: '15:00', end: '15:30', attendeeIds: [kabir.id, lena.id], chatConversationId: chat })
    const planned = r.data.event?.skedula?.id
    card = (await messages(kabir, chat)).find((m) => m.call?.id === planned)
    check('a meeting scheduled from the chat leaves its card there', r.status === 201 && card?.call.instant === false && card.call.title === 'Weekly', `${r.status} ${short(card ?? r.data)}`)
    r = await outsider.post('/calendar/entries', { kind: 'MEETING', title: 'x', date: workday, start: '15:00', end: '15:30', attendeeIds: [], chatConversationId: chat })
    check('another company can’t post a card into it', r.status === 404 || r.status === 400, `${r.status}`)
  } finally {
    for (const c of [owner, kabir, lena, noor]) c.socket?.close()
  }
}

// ─── @Pimon in chat (D47) ────────────────────────────────────────────────────

const PLAN = `# Falcon launch plan

## Budget
The approved budget for the Falcon launch is 48,750 dollars. Priya owns it.

## Date
Falcon launches on 14 March.
`

const askPimon = async (c, chat, body, extra = {}) => {
  const sent = await c.post(`/chat/conversations/${chat}/messages`, { body, ...extra })
  const id = sent.data.message?.id
  const answer = await until(async () => {
    const m = (await messages(c, chat)).find((x) => x.kind === 'PIMON' && x.replyTo?.id === id)
    return m && m.pimon.status !== 'PENDING' ? m : null
  }, 90_000, 1000)
  return answer ?? { body: `no answer (${sent.status} ${short(sent.data)})`, pimon: { status: 'NONE', sources: [], approval: null } }
}

async function pimon() {
  const check = checker('pimon')
  const { owner, kabir, lena, chat } = await company('pim')
  await kabir.post('/calendar/entries', { kind: 'BUSY', title: 'Dentist', date: workday, start: '10:00', end: '13:00' })

  const before = (await messages(owner, chat)).length
  await owner.post(`/chat/conversations/${chat}/messages`, { body: 'mail me at someone@pimon.example please' })
  await wait(1500)
  check('an email address with “pimon” in it doesn’t wake Pimon', (await messages(owner, chat)).length === before + 1)

  const [hello, booking, call] = await Promise.all([
    askPimon(lena, chat, '@Pimon hi'),
    askPimon(owner, chat, `@Pimon set up a 30 minute meeting with Kabir and Lena on ${workday} at 11:00 about the launch`),
    askPimon(kabir, chat, '@Pimon emergency hai, sabko abhi call karo, payment down hai'),
  ])
  check('it greets the person who asked', hello.pimon.status === 'ANSWERED' && /Lena/.test(hello.body), short(hello.body))
  const card = booking.pimon.approval
  check('“set up a meeting” becomes a card to confirm', card?.action === 'calendar_entry.create' && card.status === 'PENDING', `${short(booking.body)} ${short(card)}`)
  check('the card warns that Kabir is busy then', card?.details.some((d) => /⚠/.test(d) && /Kabir/.test(d)), short(card?.details))
  check('nothing is on the calendar until it’s confirmed', !(await owner.get('/meetings')).data.meetings?.some((m) => /launch/i.test(m.title)))
  if (card) {
    const others = await kabir.post(`/approvals/${card.id}/approve`)
    check('only the person who asked can confirm it', others.status === 404 || others.status === 403, `${others.status}`)
    const mine = await owner.post(`/approvals/${card.id}/approve`)
    check('they confirm, and the meeting is made', mine.status === 200 && mine.data.approval?.status === 'APPROVED', `${mine.status} ${short(mine.data)}`)
    const seen = await until(async () => (await messages(lena, chat)).find((m) => m.id === booking.id && m.pimon.approval?.status === 'APPROVED'), 5000)
    check('everyone in the chat sees that it was confirmed', !!seen)
  }
  check('an emergency becomes an urgent call to confirm', call.pimon.approval?.action === 'call.start' && /urgent/i.test(JSON.stringify(call.pimon.approval)), `${short(call.body)} ${short(call.pimon.approval)}`)

  // Documents of a meeting, asked about in that meeting's own chat.
  const now = nowFor(40)
  let r = await owner.post('/calendar/entries', { kind: 'MEETING', title: 'Falcon sync', ...now, attendeeIds: [kabir.id, lena.id], urgent: true })
  const id = r.data.event?.skedula?.id
  await owner.upload(`/meetings/${id}/documents`, 'falcon-plan.md', PLAN)
  await until(async () => (await owner.get(`/meetings/${id}/documents`)).data.documents?.[0]?.status === 'READY', 45_000, 1000)
  const ticket = await owner.post(`/meetings/${id}/join`)
  const room = ticket.data.conversationId
  check('the meeting has its own chat', ticket.status === 200 && room, `${ticket.status} ${short(ticket.data, 160)}`)
  if (room) {
    const [budget, hinglish] = await Promise.all([askPimon(kabir, room, '@Pimon what is the approved budget?'), askPimon(lena, room, '@pimon Falcon kab launch hoga?')])
    check('@Pimon in the meeting’s chat answers from its document', /48[,.]?750/.test(budget.body) && budget.pimon.sources.some((x) => x.fileName === 'falcon-plan.md'), `${short(budget.body)} ${short(budget.pimon.sources)}`)
    check('a Hinglish question works the same', /14/.test(hinglish.body) && /mar/i.test(hinglish.body), short(hinglish.body))
    const follow = await askPimon(owner, room, 'and who owns it?', { replyToId: budget.id })
    check('replying to Pimon asks it a follow-up', /Priya/.test(follow.body), short(follow.body))
  }
  await owner.post(`/meetings/${id}/end`)
}

// ─── In the browser: two people, one chat ────────────────────────────────────

async function ui() {
  const check = checker('ui')
  const { owner, kabir, lena, chat } = await company('ui')
  await kabir.post('/calendar/entries', { kind: 'BUSY', title: 'Busy', date: workday, start: '11:00', end: '12:00' })
  await lena.post('/calendar/entries', { kind: 'BUSY', title: 'Busy now', ...nowFor(60) })
  const { chromium } = await import('playwright')
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] })
  const errors = []
  const shot = (page, name) => page.screenshot({ path: `screenshots/${name}.png` }).catch(() => {})
  const open = async (client, options = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light', permissions: ['camera', 'microphone'], ...options })
    await ctx.addCookies(Object.entries(client.cookies).map(([name, value]) => ({ name, value, domain: 'localhost', path: '/' })))
    const page = await ctx.newPage()
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(`${WEB}/app/chat/${chat}`, { waitUntil: 'networkidle' })
    return page
  }
  try {
    const [mira, kab, len] = await Promise.all([open(owner), open(kabir, { viewport: { width: 390, height: 844 }, colorScheme: 'dark' }), open(lena)])

    // Scheduling over someone's plans.
    await mira.getByRole('button', { name: 'Schedule', exact: true }).click()
    await mira.locator('#entry-title').fill('Launch review')
    await mira.locator('#entry-date').fill(workday)
    await mira.locator('#entry-start').fill('11:00')
    await mira.locator('#entry-end').fill('11:30')
    const footer = mira.getByRole('dialog').locator('footer')
    await footer.getByText('Kabir has a conflict').waitFor({ timeout: 10_000 })
    check('the clash is in sight next to the save button', await footer.getByText('Kabir has a conflict').isVisible())
    await footer.getByText('Kabir has a conflict').click()
    const panel = mira.getByRole('region', { name: 'Who can make it' })
    check('pressing it shows who and when, with better times', /Kabir Test/.test(await panel.innerText()) && /Everyone can make/.test(await panel.innerText()), short(await panel.innerText()))
    await shot(mira, 'dialog-conflict')
    check('the button says what it will do', (await footer.getByRole('button', { name: 'Invite anyway' }).count()) === 1)
    await panel.locator('button').first().click()
    await footer.getByText('Everyone is free').waitFor({ timeout: 10_000 })
    check('picking a suggested time clears it', true)
    // Someone's calendar fills up while the dialog is open: the API's 409 is shown, not lost.
    const [date, start, end] = await Promise.all(['#entry-date', '#entry-start', '#entry-end'].map((s) => mira.locator(s).inputValue()))
    await lena.post('/calendar/entries', { kind: 'BUSY', title: 'Late change', date, start, end })
    await footer.getByRole('button', { name: 'Send invite' }).click()
    await footer.getByText(/Not saved yet/).waitFor({ timeout: 10_000 })
    check('a clash that appears while you type is shown before anything is saved', (await footer.getByText('Lena has a conflict').count()) === 1, short(await footer.innerText()))
    await shot(mira, 'dialog-late-conflict')
    await footer.getByRole('button', { name: 'Invite anyway' }).click()
    await mira.getByRole('region', { name: 'Meeting' }).filter({ hasText: 'Launch review' }).waitFor({ timeout: 10_000 })
    check('“Invite anyway” books it, and its card is in the chat', true)

    // A normal call leaves the busy person alone; declining is told to the caller.
    await mira.getByRole('button', { name: 'Call', exact: true }).click()
    await mira.getByText(/doesn’t ring for Lena/).waitFor({ timeout: 10_000 })
    check('before calling you see who is busy', true)
    await mira.getByRole('button', { name: 'Call now' }).click()
    const ringing = kab.getByTestId('incoming-call')
    await ringing.waitFor({ timeout: 15_000 })
    await wait(400)
    await shot(kab, 'incoming-call-phone')
    check('the call rings on a phone-sized screen; the busy person’s stays quiet', (await len.getByTestId('incoming-call').count()) === 0)
    await ringing.getByRole('button', { name: 'Can’t talk' }).click()
    await ringing.waitFor({ state: 'detached', timeout: 5000 })
    check('“Can’t talk” stops the ringing', true)
    await mira.locator('section[aria-label="Video"]').waitFor({ timeout: 20_000 })
    await shot(mira, 'call-room')
    await mira.getByRole('button', { name: 'End for everyone' }).click()
    await mira.waitForURL(/\/app\/chat/, { timeout: 15_000 })
    check('ending the call brings you back to its chat', true)

    // An emergency from the dialog: over everyone's plans, and everybody's screen rings.
    await mira.getByRole('button', { name: 'Schedule', exact: true }).click()
    await mira.locator('#entry-title').fill('Payments are down')
    await mira.getByRole('button', { name: 'Now', exact: true }).click()
    await mira.getByRole('switch', { name: 'Urgent' }).click()
    await mira.getByRole('button', { name: 'Book urgent meeting' }).click()
    await len.getByTestId('incoming-call').waitFor({ timeout: 25_000 })
    check('an urgent meeting now rings the busy person too', /Urgent/.test(await len.getByTestId('incoming-call').innerText()))
    await shot(len, 'incoming-urgent')
    await len.getByRole('button', { name: 'Answer' }).click()
    await len.locator('section[aria-label="Video"]').waitFor({ timeout: 20_000 })
    const both = await until(async () => /Mira/.test(await len.locator('section[aria-label="Video"]').innerText()) && /Lena/.test(await mira.locator('section[aria-label="Video"]').innerText()), 20_000)
    check('answering puts both in the room', both)
    await shot(len, 'urgent-room')
    await Promise.all([mira, len].map((p) => p.goto(`${WEB}/app/chat/${chat}`, { waitUntil: 'networkidle' })))

    // @Pimon: proposed for everyone to see, confirmed by the one who asked.
    await mira.getByRole('textbox', { name: 'Message' }).click()
    await mira.keyboard.type('@pi')
    await mira.keyboard.press('Tab')
    await mira.keyboard.type(`set up 30 minutes with Kabir and Lena on ${workday} at 17:00 about pricing`)
    await mira.keyboard.press('Enter')
    const cardFor = (page, name) => page.getByRole('region', { name })
    await cardFor(mira, 'Pimon needs your OK').waitFor({ timeout: 90_000 })
    await cardFor(len, 'Waiting for Mira').waitFor({ timeout: 10_000 })
    check('others see Pimon’s card but can’t press Confirm', (await cardFor(len, 'Waiting for Mira').getByRole('button').count()) === 0)
    await shot(mira, 'pimon-card'); await shot(len, 'pimon-card-other')
    await cardFor(mira, 'Pimon needs your OK').getByRole('button', { name: 'Confirm' }).click()
    await cardFor(len, 'Pimon asked').getByText('Open calendar').waitFor({ timeout: 15_000 })
    check('after Confirm everyone sees it was done', true)
    await shot(kab, 'chat-phone-dark')
    const wide = await kab.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    check('nothing runs off the phone screen', wide <= 0, `${wide}px`)
    check('no page errors', errors.length === 0, short(errors.join(' | ')))
  } catch (error) {
    let i = 0
    for (const c of browser.contexts()) for (const p of c.pages()) await shot(p, `together-stopped-${i++}`)
    check('the browser run finished', false, short(error.message, 500))
  } finally {
    await browser.close()
  }
}

const PARTS = { conflicts, calls, pimon, ui }
const chosen = process.argv.slice(2).filter((p) => PARTS[p])
await Promise.all(
  (chosen.length ? chosen : Object.keys(PARTS)).map((p) =>
    PARTS[p]().catch((error) => checker(p)('finished without an error', false, short(error.stack ?? error.message, 500))),
  ),
)
const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} passed`)
for (const f of failed) console.log(`  FAIL ${f.name}`)
process.exit(failed.length ? 1 : 0)
