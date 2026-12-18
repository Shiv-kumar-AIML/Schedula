// Two API instances sharing state through Redis (docs/00_BLUEPRINT.md §9, Phase 3a), end to end.
// Needs the second instance:  docker compose -f docker-compose.local.yml --profile scale up -d api-2
// Instance A = 4050, instance B = 4054. Same database, same Redis, same cookies.
// Only creates users on skedula.test; `npm run cleanup` removes them.
import { io } from 'socket.io-client'

const A = 'http://localhost:4050'
const B = process.env.API_2_ORIGIN || 'http://localhost:4054'
const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`)
}

// One person's session; `on` picks which instance a call goes to (the cookies work on both).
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
  async req(origin, method, path, body) {
    if (!this.cookies['XSRF-TOKEN']) this.store(await fetch(`${origin}/api/app/auth/config`))
    const h = { Cookie: this.header() }
    if (body !== undefined) h['Content-Type'] = 'application/json'
    if (method !== 'GET') h['X-XSRF-TOKEN'] = decodeURIComponent(this.cookies['XSRF-TOKEN'] ?? '')
    const res = await fetch(`${origin}/api/app${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) })
    this.store(res)
    const text = await res.text()
    let data; try { data = JSON.parse(text) } catch { data = text }
    return { status: res.status, data, headers: res.headers }
  }
  get(origin, p) { return this.req(origin, 'GET', p) }
  post(origin, p, b = {}) { return this.req(origin, 'POST', p, b) }
}

const connect = (origin, client) =>
  new Promise((resolve) => {
    const socket = io(origin, { transports: ['websocket'], extraHeaders: { Cookie: client.header() }, reconnection: false })
    socket.events = []
    socket.onAny((event, payload) => socket.events.push({ event, payload }))
    socket.on('connect', () => resolve({ socket, error: null }))
    socket.on('connect_error', (error) => resolve({ socket, error: error.message }))
  })

const waitFor = async (socket, predicate, ms = 4000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    const hit = socket.events.find(predicate)
    if (hit) return hit
    await new Promise((r) => setTimeout(r, 50))
  }
  return null
}

// draft-7 header: `RateLimit: limit=120, remaining=118, reset=60`
const remaining = (headers) => Number(/remaining=(\d+)/.exec(headers.get('ratelimit') ?? '')?.[1] ?? NaN)

const run = async () => {
  for (const [label, origin] of [['A', A], ['B', B]]) {
    const ok = await fetch(`${origin}/health`).then((r) => r.ok).catch(() => false)
    check(`instance ${label} (${origin}) is up`, ok)
    if (!ok) {
      console.log('Start the second instance first: docker compose -f docker-compose.local.yml --profile scale up -d api-2')
      process.exitCode = 1
      return
    }
  }

  const owner = new Client()
  const amit = new Client()
  const stamp = Date.now().toString(36)
  let r = await owner.post(A, '/auth/register', { firstName: 'Scale', email: `scale-owner-${stamp}@skedula.test`, password: 'e2e-pass-1234', organizationName: 'E2E Scale Co', timezone: 'Asia/Kolkata' })
  check('owner registers on instance A', r.status === 201, String(r.status))
  const link = await owner.post(A, '/invitations', {})
  await amit.post(B, '/auth/register', { firstName: 'Amit', email: `scale-amit-${stamp}@skedula.test`, password: 'e2e-pass-1234', organizationName: 'Scale Amit Own', timezone: 'Asia/Kolkata' })
  r = await amit.post(B, '/invitations/accept', { token: link.data.url.split('/invite/')[1] })
  check('a colleague signs up and joins on instance B', r.status === 200, String(r.status))
  const ownerId = (await owner.get(B, '/auth/me')).data.user.id
  const amitId = (await amit.get(A, '/auth/me')).data.user.id
  check('a session from one instance is accepted by the other', !!ownerId && !!amitId)

  // ── Sockets on different instances ──────────────────────────────────────
  const ownerSock = await connect(A, owner)
  const amitSock = await connect(B, amit)
  check('owner on A and colleague on B both connect to realtime', !ownerSock.error && !amitSock.error, ownerSock.error ?? amitSock.error ?? '')

  const online = await waitFor(ownerSock.socket, (e) => e.event === 'presence:update' && e.payload.userId === amitId && e.payload.online)
  check('A hears that the colleague on B came online', !!online)
  const snapshot = await waitFor(amitSock.socket, (e) => e.event === 'presence:snapshot')
  check('B’s presence snapshot includes the owner connected to A', !!snapshot?.payload.userIds.includes(ownerId), JSON.stringify(snapshot?.payload.userIds ?? []))
  r = await amit.get(A, '/chat/conversations')
  check('the online list from either instance covers both', r.data.onlineUserIds?.includes(ownerId) && r.data.onlineUserIds?.includes(amitId))

  // ── A write on A reaches a socket on B ─────────────────────────────────
  r = await owner.post(A, '/chat/conversations/direct', { userId: amitId })
  const cid = r.data.conversation?.id
  check('owner opens a direct conversation on A', !!cid, String(r.status))
  const remainingOnA = remaining(r.headers)
  r = await owner.post(A, `/chat/conversations/${cid}/messages`, { body: 'Hello from instance A', clientId: 'scale-1' })
  const sent = r.data.message
  const pushed = await waitFor(amitSock.socket, (e) => e.event === 'message:new' && e.payload.message.id === sent?.id)
  check('a message saved through A is pushed live to the socket on B', !!pushed)

  r = await amit.post(B, `/chat/conversations/${cid}/messages`, { body: 'And back from B', clientId: 'scale-2' })
  const back = await waitFor(ownerSock.socket, (e) => e.event === 'message:new' && e.payload.message.id === r.data.message?.id)
  check('…and the reply saved through B reaches the socket on A', !!back)

  // ── One rate-limit budget across instances ─────────────────────────────
  r = await owner.post(B, `/chat/conversations/${cid}/messages`, { body: 'Counting', clientId: 'scale-3' })
  const remainingOnB = remaining(r.headers)
  check('the rate limit is shared: B continues the count A started', remainingOnB === remainingOnA - 2, `A=${remainingOnA} B=${remainingOnB}`)

  // ── Offline only when the last socket anywhere closes ──────────────────
  const amitSecond = await connect(A, amit)
  amitSock.socket.close()
  await new Promise((res) => setTimeout(res, 800))
  check('closing one of two tabs (B) does not mark them offline', !ownerSock.socket.events.some((e) => e.event === 'presence:update' && e.payload.userId === amitId && !e.payload.online))
  amitSecond.socket.close()
  const offline = await waitFor(ownerSock.socket, (e) => e.event === 'presence:update' && e.payload.userId === amitId && !e.payload.online)
  check('closing the last tab (A) marks them offline everywhere', !!offline)
  ownerSock.socket.close()

  const failed = results.filter((x) => !x.ok)
  console.log(`\n${results.length - failed.length}/${results.length} passed`)
  if (failed.length) {
    console.log('FAILED:', failed.map((f) => f.name))
    process.exitCode = 1
  }
}

run().catch((e) => { console.error('CRASH', e); process.exit(1) })
