// Calendar & scheduling (phase 2), end to end against the RUNNING api, ai-service and database.
// Test users have no Google/Microsoft calendar, so this proves the rules that don't need one:
// working hours, unknown calendars never blocking (or being called free), scoping, and Pimon
// using the scheduler with the real model. Only creates users on skedula.test.

const ORIGIN = 'http://localhost:4050'
const API = `${ORIGIN}/api/app`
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
  csrf() { return decodeURIComponent(this.cookies['XSRF-TOKEN'] ?? '') }
  async req(method, path, body, { raw = false } = {}) {
    if (!this.cookies['XSRF-TOKEN']) { const r = await fetch(`${API}/auth/config`, { headers: { Cookie: this.header() } }); this.store(r) }
    const h = { Cookie: this.header() }
    if (body !== undefined) h['Content-Type'] = 'application/json'
    if (method !== 'GET') h['X-XSRF-TOKEN'] = this.csrf()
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
  put(p, b, o) { return this.req('PUT', p, b, o) }
  del(p, o) { return this.req('DELETE', p, undefined, o) }
  async upload(conversationId, fileName, bytes, type = 'application/octet-stream') {
    const form = new FormData()
    form.append('file', new Blob([bytes], { type }), fileName)
    const res = await fetch(`${API}/chat/conversations/${conversationId}/attachments`, {
      method: 'POST',
      headers: { Cookie: this.header(), 'X-XSRF-TOKEN': this.csrf() },
      body: form,
    })
    return { status: res.status, data: await res.json().catch(() => null) }
  }
}

const register = (c, first, email, org) =>
  c.post('/auth/register', { firstName: first, email, password: 'e2e-pass-1234', organizationName: org, timezone: 'Asia/Kolkata' })

const dayKey = (offset) => {
  const d = new Date(Date.now() + offset * 86_400_000)
  return d.toISOString().slice(0, 10)
}

// Minutes since local midnight in a zone, for checking working hours.
const localMinutes = (iso, timeZone) => {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso))
  return Number(parts.find((p) => p.type === 'hour').value) * 60 + Number(parts.find((p) => p.type === 'minute').value)
}

const run = async () => {
  const lead = new Client('lead')
  const kabir = new Client('kabir')
  await register(lead, 'Leena', 'cal-lead@skedula.test', 'E2E Calendar Co')
  const link = await lead.post('/invitations', {})
  await register(kabir, 'Kabir', 'cal-kabir@skedula.test', 'Kabir Own')
  await kabir.post('/invitations/accept', { token: link.data.url.split('/invite/')[1] })
  const ids = { lead: (await lead.get('/auth/me')).data.user.id, kabir: (await kabir.get('/auth/me')).data.user.id }

  // ── Working hours ──────────────────────────────────────────────────────
  let r = await lead.get('/calendar/me')
  check('a new person has default working hours (Mon–Fri 09:00–18:00)', r.status === 200 && r.data.workingHours.start === '09:00' && r.data.workingHours.days.join() === '1,2,3,4,5')
  check('no calendar connected is reported honestly', r.data.calendar.status === 'not_connected')
  r = await kabir.put('/calendar/working-hours', { days: [1, 2, 3, 4, 5, 6], start: '11:00', end: '20:00', timeZone: 'Europe/London' })
  check('Kabir sets his working hours and timezone', r.status === 200 && r.data.timeZone === 'Europe/London' && r.data.workingHours.start === '11:00')
  r = await kabir.put('/calendar/working-hours', { days: [1], start: '10:00', end: '10:30' })
  check('a working day shorter than an hour is refused', r.status === 400)

  // ── Slots ──────────────────────────────────────────────────────────────
  // Pick the next weekday a few days out so "now" never cuts the day short.
  let offset = 3
  while ([0, 6].includes(new Date(Date.now() + offset * 86_400_000).getUTCDay())) offset++
  const day = dayKey(offset)
  r = await lead.post('/calendar/slots', { attendeeIds: [ids.kabir], durationMin: 45, from: day, to: day })
  check('slots come back for the lead and Kabir', r.status === 200 && r.data.slots.length > 0, `${r.status} ${r.data.slots?.length}`)
  const inHours = (r.data.slots ?? []).every((s) => {
    const leadStart = localMinutes(s.start, 'Asia/Kolkata'), leadEnd = localMinutes(s.end, 'Asia/Kolkata')
    const kStart = localMinutes(s.start, 'Europe/London'), kEnd = localMinutes(s.end, 'Europe/London')
    return leadStart >= 540 && leadEnd <= 1080 && kStart >= 660 && kEnd <= 1200
  })
  check('every slot is inside BOTH people’s working hours, each in their own timezone', inHours)
  check('people without a connected calendar are listed, not assumed free', r.data.unknown?.length === 2 && r.data.slots.every((s) => /known calendar/i.test(s.reason)))
  const sharedSlot = r.data.slots?.[0]
  r = await lead.post('/calendar/slots', { attendeeIds: [], durationMin: 5, from: day, to: day })
  check('a 5-minute meeting is refused', r.status === 400)

  // ── Scoping ────────────────────────────────────────────────────────────
  const outsider = new Client('outsider')
  await register(outsider, 'Otto', 'cal-otto@skedula.test', 'Otto Co')
  const ottoId = (await outsider.get('/auth/me')).data.user.id
  r = await lead.post('/calendar/availability', { userIds: [ottoId], from: day, to: day })
  check('you cannot read the calendar of someone in another workspace', r.status === 400)
  r = await lead.get('/people/resolve?names=Kabir,Otto')
  check('names resolve only inside your workspace', r.status === 200 && r.data.results[0].match === 'exact' && r.data.results[0].people[0].userId === ids.kabir && r.data.results[1].match === 'none')

  // ── Your own calendar view ─────────────────────────────────────────────
  r = await lead.get(`/calendar/events?from=${day}&to=${day}`)
  check('your calendar view says the calendar isn’t connected (no made-up events)', r.status === 200 && r.data.status === 'not_connected' && r.data.events.length === 0 && r.data.timeZone === 'Asia/Kolkata')
  r = await lead.get(`/calendar/events?from=${day}&to=${day}&userId=${ids.kabir}`)
  check('nobody can ask for someone else’s events', r.status === 400)

  // ── Pimon with the real model ──────────────────────────────────────────
  {
    const res = await lead.req('POST', '/ai/chat', { message: 'What meetings do I have tomorrow?' }, { raw: true })
    const reply = await res.json().catch(() => ({}))
    const text = String(reply.reply ?? '')
    check('Pimon reads your own calendar and says it isn’t connected, without inventing meetings', res.status === 200 && /connect/i.test(text) && !/\d(:\d\d)?\s?(am|pm)/i.test(text), text.replace(/\s+/g, ' ').slice(0, 200))
  }

  const res = await lead.req('POST', '/ai/chat', { message: `Find a 45 minute slot with Kabir on ${new Date(Date.now() + offset * 86_400_000).toLocaleDateString('en-US', { weekday: 'long' })}` }, { raw: true })
  const reply = await res.json().catch(() => ({}))
  const text = String(reply.reply ?? '')
  check('Pimon answers a scheduling request', res.status === 200 && text.length > 20, text.slice(0, 160))
  // The scheduler found exactly one shared time (Kabir works London hours): Pimon must offer it,
  // and not the lead's solo times.
  const expected = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' }).format(new Date(sharedSlot.start)).replace(/:00/, '').replace(/\s?(AM|PM)/i, '')
  check('Pimon offers the time the scheduler computed for BOTH people', text.includes(expected) && !/9:30\s?am/i.test(text), `expected ${expected}`)
  check('Pimon offers times and never claims it booked', /\d(:\d\d)?\s?(am|pm)/i.test(text) && !/\b(booked|invite (has been |was )?sent|scheduled the meeting)\b/i.test(text), text.replace(/\s+/g, ' ').slice(0, 200))
  check('Pimon says it could not check calendars that aren’t connected', /connect|couldn.t check|could not check|calendar/i.test(text))

  // ── Adding to Skedula's calendar (D28) ─────────────────────────────────
  // On the next weekday, so it doesn't change the slot Pimon was checked against.
  let offset2 = offset + 1
  while ([0, 6].includes(new Date(Date.now() + offset2 * 86_400_000).getUTCDay())) offset2++
  const day2 = dayKey(offset2)
  r = await lead.post('/calendar/entries', { kind: 'MEETING', title: 'E2E sync', date: day2, start: '16:30', end: '17:15', attendeeIds: [ids.kabir, ottoId] })
  check('you can’t invite someone from another workspace', r.status === 400)
  r = await lead.post('/calendar/entries', { kind: 'MEETING', title: 'E2E sync', date: day2, start: '17:15', end: '16:30', attendeeIds: [ids.kabir] })
  check('a meeting that ends before it starts is refused', r.status === 400)
  r = await lead.post('/calendar/entries', { kind: 'MEETING', title: 'E2E sync', date: day2, start: '16:30', end: '17:15', location: 'Room 2', attendeeIds: [ids.kabir] })
  const meetingId = r.data.event?.skedula?.id
  check('the lead adds a meeting with Kabir (in the lead’s timezone)', r.status === 201 && r.data.event.start === new Date(`${day2}T16:30:00+05:30`).toISOString(), `${r.status} ${r.data.event?.start}`)
  r = await kabir.post('/calendar/entries', { kind: 'BUSY', title: 'Kabir private focus', date: day2, start: '11:45', end: '12:30' })
  const busyId = r.data.event?.skedula?.id
  check('Kabir blocks busy time (in his own timezone)', r.status === 201 && r.data.event.start === new Date(`${day2}T11:45:00Z`).toISOString(), `${r.status} ${r.data.event?.start}`)

  r = await kabir.get(`/calendar/events?from=${day2}&to=${day2}`)
  const kabirSees = r.data.events?.map((e) => e.title) ?? []
  check('Kabir sees the meeting he was invited to, with his own busy time', kabirSees.includes('E2E sync') && kabirSees.includes('Kabir private focus'), kabirSees.join(', '))
  r = await lead.get(`/calendar/events?from=${day2}&to=${day2}`)
  check('the lead sees the meeting but never Kabir’s busy title', r.data.events?.some((e) => e.title === 'E2E sync') && !JSON.stringify(r.data).includes('private focus'))
  r = await lead.post('/calendar/availability', { userIds: [ids.kabir], from: day2, to: day2 })
  const kb = r.data.people?.[0]
  check('Kabir’s Skedula entries count as busy, while his calendar stays “unknown”', kb?.busy?.length === 2 && kb.calendarKnown === false && !JSON.stringify(r.data).includes('private focus'))
  r = await lead.post('/calendar/slots', { attendeeIds: [ids.kabir], durationMin: 45, from: day2, to: day2 })
  check('the scheduler works around both: no 45-minute overlap is left that day', r.status === 200 && r.data.slots.length === 0 && !!r.data.closest, JSON.stringify(r.data.slots?.map((x) => x.start)))

  r = await kabir.del(`/calendar/entries/${meetingId}`)
  check('only the person who added a meeting can remove it (403 for a guest)', r.status === 403)
  r = await outsider.del(`/calendar/entries/${meetingId}`)
  check('someone from another workspace gets 404', r.status === 404)
  r = await lead.put(`/calendar/entries/${meetingId}`, { kind: 'MEETING', title: 'E2E sync (moved)', date: day2, start: '09:00', end: '09:30', attendeeIds: [] })
  check('the lead moves it and drops Kabir', r.status === 200 && r.data.event.title === 'E2E sync (moved)')
  r = await kabir.get(`/calendar/events?from=${day2}&to=${day2}`)
  check('Kabir no longer sees it', !r.data.events?.some((e) => e.title.startsWith('E2E sync')))
  r = await lead.del(`/calendar/entries/${meetingId}`)
  const r2 = await kabir.del(`/calendar/entries/${busyId}`)
  check('both remove their own entries', r.status === 204 && r2.status === 204)

  // ── Pimon proposes, the person confirms (approval flow) ───────────────
  {
    const label = new Date(`${day2}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
    const res = await lead.req('POST', '/ai/chat', { message: `Add busy time for lunch on ${label}, 1 pm to 2 pm` }, { raw: true })
    const reply = await res.json().catch(() => ({}))
    const text = String(reply.reply ?? '')
    const conv = reply.conversationId
    let list = await lead.get(`/approvals?conversationId=${conv}`)
    const proposal = list.data.approvals?.[0]
    check('Pimon proposes lunch as busy time, with the right time written by code', proposal?.status === 'PENDING' && /lunch/i.test(proposal.summary) && /1:00 PM – 2:00 PM/.test(proposal.details?.[0] ?? ''), JSON.stringify(proposal?.details))
    check('Pimon asks for the OK and doesn’t claim it’s added', /confirm/i.test(text) && !/\b(i(’|')ve|i have) added\b|has been added|is now (on|in) your calendar/i.test(text), text.replace(/\s+/g, ' ').slice(0, 200))
    let ev = await lead.get(`/calendar/events?from=${day2}&to=${day2}`)
    check('nothing is saved before the person confirms', !ev.data.events?.some((e) => /lunch/i.test(e.title)))
    let r3 = await lead.post(`/approvals/${proposal?.id}/approve`, {})
    check('confirming adds it and says exactly what was added', r3.status === 200 && r3.data.approval.status === 'APPROVED' && /added to your calendar/.test(r3.data.approval.resultText), r3.data.approval?.resultText)
    r3 = await lead.post(`/approvals/${proposal?.id}/approve`, {})
    ev = await lead.get(`/calendar/events?from=${day2}&to=${day2}`)
    const lunches = ev.data.events?.filter((e) => /lunch/i.test(e.title)) ?? []
    check('a second confirm doesn’t add it twice', r3.status === 200 && lunches.length === 1 && lunches[0].start === new Date(`${day2}T13:00:00+05:30`).toISOString(), `${lunches.length} ${lunches[0]?.start}`)
    r3 = await kabir.post(`/approvals/${proposal?.id}/approve`, {})
    check('nobody else can confirm your approval (404)', r3.status === 404)

    // Cancel: nothing happens.
    const res2 = await lead.req('POST', '/ai/chat', { message: `Also block ${label} from 4 pm to 5 pm as busy for focus time`, conversationId: conv }, { raw: true })
    await res2.json().catch(() => ({}))
    list = await lead.get(`/approvals?conversationId=${conv}`)
    const second = list.data.approvals?.find((a) => a.status === 'PENDING')
    r3 = await lead.post(`/approvals/${second?.id}/reject`, {})
    ev = await lead.get(`/calendar/events?from=${day2}&to=${day2}`)
    check('cancelling saves nothing', r3.status === 200 && r3.data.approval.status === 'REJECTED' && !ev.data.events?.some((e) => /focus/i.test(e.title)))
    for (const e of lunches) await lead.del(`/calendar/entries/${e.skedula.id}`)

    // The owner's stuck conversation (2026-11-20): someone not in the workspace, then "leave him".
    // Pimon must not keep asking for him — the busy time is proposed by the second message.
    let conv2 = null, found = null
    for (const msg of [`add busy meeting with Zorawar on ${label} at 5 pm for 2 hr`, 'leave Zorawar, just add the busy schedule']) {
      const rr = await lead.req('POST', '/ai/chat', { message: msg, ...(conv2 ? { conversationId: conv2 } : {}) }, { raw: true })
      const body = await rr.json().catch(() => ({}))
      conv2 = body.conversationId
      found = (await lead.get(`/approvals?conversationId=${conv2}`)).data.approvals?.find((a) => a.status === 'PENDING')
      if (found) break
    }
    check('someone not in the workspace never blocks it: busy time 5–7 pm is proposed by the 2nd message', /5:00 PM – 7:00 PM/.test(found?.details?.[0] ?? ''), JSON.stringify(found?.details))
    if (found) await lead.post(`/approvals/${found.id}/reject`, {})
  }

  const failed = results.filter((x) => !x.ok)
  console.log(`\n${results.length - failed.length}/${results.length} passed`)
  if (failed.length) {
    console.log('FAILED:', failed.map((f) => f.name))
    process.exitCode = 1
  }
}

run().catch((e) => { console.error('CRASH', e); process.exit(1) })
