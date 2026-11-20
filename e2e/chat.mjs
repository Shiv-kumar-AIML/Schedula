// Team chat + company-domain lock, end to end against the RUNNING api (4050) and database.
// Only creates users on skedula.test / other.skedula.test; `npm run cleanup` removes them.
import { readFileSync } from 'node:fs'
import { io } from 'socket.io-client'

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

const tokenOf = (url) => url.split('/invite/')[1]

// A socket that records every event it receives.
const connect = (client, extra = {}) =>
  new Promise((resolve) => {
    const socket = io(ORIGIN, { transports: ['websocket'], extraHeaders: { Cookie: client.header(), ...extra }, reconnection: false })
    socket.events = []
    socket.onAny((event, payload) => socket.events.push({ event, payload }))
    socket.on('connect', () => resolve({ socket, error: null }))
    socket.on('connect_error', (error) => resolve({ socket, error: error.message }))
  })

const waitFor = async (socket, predicate, ms = 3000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    const hit = socket.events.find(predicate)
    if (hit) return hit
    await new Promise((r) => setTimeout(r, 50))
  }
  return null
}

// 1×1 transparent PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')

const run = async () => {
  // ── A. Company domain lock ──────────────────────────────────────────────
  const owner = new Client('owner')
  let r = await register(owner, 'Chandni', 'chat-owner@skedula.test', 'E2E Chat Co')
  check('owner registers a workspace with a company email', r.status === 201, String(r.status))
  const me = await owner.get('/auth/me')
  check('the workspace is locked to the owner’s domain', me.data.organization?.emailDomain === 'skedula.test', me.data.organization?.emailDomain)

  r = await register(new Client('gmail'), 'Personal', 'e2e-personal-never-created@gmail.com', 'Gmail Co')
  // Development can allow personal addresses (api/.env ALLOW_PERSONAL_EMAIL_WORKSPACES=true); production never does.
  const personalAllowed = /^ALLOW_PERSONAL_EMAIL_WORKSPACES=true$/m.test(readFileSync(new URL('../api/.env', import.meta.url), 'utf8'))
  if (personalAllowed) check('a personal Gmail address gets a workspace with no domain lock (dev flag on)', r.status === 201, String(r.status))
  else check('a personal Gmail address cannot create a workspace', r.status === 400 && r.data.code === 'PERSONAL_EMAIL', String(r.status))

  r = await owner.post('/invitations', { email: 'someone@gmail.com' })
  check('inviting an email outside the company domain is refused', r.status === 400 && r.data.code === 'DOMAIN_MISMATCH', String(r.status))

  const link = await owner.post('/invitations', {})
  const outsider = new Client('outsider')
  await register(outsider, 'Otto', 'otto@other.skedula.test', 'Other Co')
  const preview = await outsider.get(`/invitations/preview/${tokenOf(link.data.url)}`)
  check('the invite preview names the required domain', preview.data.emailDomain === 'skedula.test')
  r = await outsider.post('/invitations/accept', { token: tokenOf(link.data.url) })
  check('someone from another domain cannot join through a shared link', r.status === 403 && r.data.code === 'INVITE_DOMAIN_MISMATCH', String(r.status))

  const amit = new Client('amit')
  const bela = new Client('bela')
  await register(amit, 'Amit', 'chat-amit@skedula.test', 'Amit Own')
  await register(bela, 'Bela', 'chat-bela@skedula.test', 'Bela Own')
  r = await amit.post('/invitations/accept', { token: tokenOf(link.data.url) })
  const r2 = await bela.post('/invitations/accept', { token: tokenOf(link.data.url) })
  check('colleagues on the company domain join through the same link', r.status === 200 && r2.status === 200)

  const ids = {}
  for (const [name, c] of [['owner', owner], ['amit', amit], ['bela', bela]]) ids[name] = (await c.get('/auth/me')).data.user.id

  // ── B. Team channel ─────────────────────────────────────────────────────
  r = await owner.post('/teams', { name: 'Design Crew', memberIds: [ids.amit, ids.bela] })
  const teamId = r.data.team?.id
  check('team lead creates a team with two colleagues', r.status === 201)

  const amitSock = await connect(amit)
  const ownerSock = await connect(owner)
  check('a signed-in member connects to realtime', !amitSock.error && !ownerSock.error, amitSock.error ?? ownerSock.error ?? '')
  check('realtime reports who is online', !!(await waitFor(amitSock.socket, (e) => e.event === 'presence:snapshot')))

  r = await owner.get('/chat/conversations')
  const channel = r.data.conversations?.find((c) => c.kind === 'TEAM' && c.team?.id === teamId)
  check('the team’s channel appears in each member’s chat list', !!channel && channel.title === 'Design Crew')
  const cid = channel?.id

  r = await owner.post(`/chat/conversations/${cid}/messages`, { body: 'Kick-off notes are up. Please read before Friday.', clientId: 'c-1' })
  const first = r.data.message
  check('sending a message in the team channel', r.status === 201 && r.data.clientId === 'c-1' && first?.author.userId === ids.owner)
  const pushed = await waitFor(amitSock.socket, (e) => e.event === 'message:new' && e.payload.message.id === first?.id)
  check('the message is pushed live to the other members', !!pushed)

  r = await amit.get('/chat/conversations')
  check('it counts as unread for them', r.data.conversations.find((c) => c.id === cid)?.unreadCount === 1)
  await amit.post(`/chat/conversations/${cid}/read`)
  r = await amit.get('/chat/conversations')
  check('opening it clears the unread count', r.data.conversations.find((c) => c.id === cid)?.unreadCount === 0)
  check('the read mark reaches the sender live', !!(await waitFor(ownerSock.socket, (e) => e.event === 'conversation:read' && e.payload.userId === ids.amit)))

  amitSock.socket.emit('typing', { conversationId: cid })
  check('typing is shown to the others', !!(await waitFor(ownerSock.socket, (e) => e.event === 'typing' && e.payload.userId === ids.amit)))

  r = await amit.post(`/chat/conversations/${cid}/messages`, { body: 'On it 👀', replyToId: first?.id })
  const reply = r.data.message
  check('replying quotes the original message', r.status === 201 && reply?.replyTo?.id === first?.id && reply.replyTo.authorName === 'Chandni')

  r = await bela.post(`/chat/messages/${first?.id}/reactions`, { emoji: '👍' })
  check('reacting with an emoji', r.status === 200 && r.data.reactions?.[0]?.emoji === '👍' && r.data.reactions[0].count === 1)
  r = await bela.post(`/chat/messages/${first?.id}/reactions`, { emoji: '👍' })
  check('reacting again removes it', r.status === 200 && r.data.reactions.length === 0)
  r = await bela.post(`/chat/messages/${first?.id}/reactions`, { emoji: 'lol' })
  check('a reaction must be a single emoji', r.status === 400)

  r = await bela.patch(`/chat/messages/${reply?.id}`, { body: 'hijacked' })
  check('nobody can edit someone else’s message', r.status === 403)
  r = await amit.patch(`/chat/messages/${reply?.id}`, { body: 'On it, will read tonight' })
  check('editing your own message marks it edited', r.status === 200 && !!r.data.message.editedAt)
  r = await bela.del(`/chat/messages/${reply?.id}`)
  check('a member cannot delete someone else’s message', r.status === 403)
  r = await owner.del(`/chat/messages/${reply?.id}`)
  check('the workspace owner can remove any message', r.status === 200 && r.data.message.deleted === true && r.data.message.body === '')

  for (let i = 0; i < 3; i++) await owner.post(`/chat/conversations/${cid}/messages`, { body: `Update ${i + 1}` })
  const page1 = await owner.get(`/chat/conversations/${cid}/messages?limit=2`)
  const page2 = await owner.get(`/chat/conversations/${cid}/messages?limit=2&before=${page1.data.messages[0].id}`)
  check('history loads in pages, oldest first', page1.data.hasMore && page1.data.messages.map((m) => m.body).join() === 'Update 2,Update 3' && page2.data.messages.at(-1).body === 'Update 1')

  // ── C. Files ────────────────────────────────────────────────────────────
  r = await amit.upload(cid, 'mockup.png', PNG, 'image/png')
  const png = r.data?.attachment
  check('uploading an image', r.status === 201 && png?.mimeType === 'image/png')
  r = await amit.upload(cid, 'invoice.pdf', Buffer.from('MZ\x90\x00 this is really an exe'), 'application/pdf')
  check('a file that only pretends to be a PDF is refused', r.status === 415)
  r = await bela.post(`/chat/conversations/${cid}/messages`, { body: 'mine now', attachmentIds: [png?.id] })
  check('nobody can send someone else’s upload', r.status === 400)
  r = await amit.post(`/chat/conversations/${cid}/messages`, { body: 'First mockup', attachmentIds: [png?.id] })
  check('sending a message with a file', r.status === 201 && r.data.message.attachments[0]?.id === png?.id)
  let file = await bela.get(`/chat/attachments/${png?.id}`, { raw: true })
  check('teammates can open the file', file.status === 200 && file.headers.get('content-type') === 'image/png' && file.headers.get('x-content-type-options') === 'nosniff')
  r = await owner.get(`/chat/conversations/${cid}/files`)
  check('the channel lists its shared files', r.data.files?.some((f) => f.id === png?.id && f.sharedBy?.userId === ids.amit))
  file = await outsider.get(`/chat/attachments/${png?.id}`, { raw: true })
  check('another company cannot fetch the file', file.status === 404)

  // ── D. Direct messages and groups ───────────────────────────────────────
  r = await amit.post('/chat/conversations/direct', { userId: ids.bela })
  const dm = r.data.conversation
  check('starting a direct message', r.status === 201 && dm?.kind === 'DIRECT' && dm.members[0]?.userId === ids.bela)
  r = await bela.post('/chat/conversations/direct', { userId: ids.amit })
  check('the pair always shares one direct conversation', r.status === 200 && r.data.conversation.id === dm?.id)
  r = await owner.get(`/chat/conversations/${dm?.id}/messages`)
  check('a direct message is private to the two of them', r.status === 404)
  r = await amit.post('/chat/conversations/direct', { userId: ids.amit })
  check('you cannot message yourself', r.status === 400)
  r = await outsider.post('/chat/conversations/direct', { userId: ids.amit })
  check('someone from another workspace cannot start a chat', r.status === 400)

  r = await owner.post('/chat/conversations/group', { title: 'Launch', userIds: [ids.amit] })
  const group = r.data.conversation
  check('creating a named group', r.status === 201 && group?.title === 'Launch')
  check('the new group is pushed to its members', !!(await waitFor(amitSock.socket, (e) => e.event === 'conversation:changed' && e.payload.conversationId === group?.id)))
  r = await bela.get(`/chat/conversations/${group?.id}`)
  check('people outside the group cannot see it', r.status === 404)
  await amit.post(`/chat/conversations/${group?.id}/members`, { userIds: [ids.bela] })
  r = await bela.get(`/chat/conversations/${group?.id}`)
  check('any member can add colleagues to a group', r.status === 200 && r.data.members.length === 3)
  await bela.post(`/chat/conversations/${group?.id}/leave`)
  r = await bela.get(`/chat/conversations/${group?.id}`)
  check('leaving a group ends access', r.status === 404)

  // ── E. Membership follows the team ──────────────────────────────────────
  await owner.del(`/teams/${teamId}/members/${ids.bela}`)
  r = await bela.get(`/chat/conversations/${cid}/messages`)
  const gone = await bela.get(`/chat/attachments/${png?.id}`, { raw: true })
  check('removed from the team → the channel and its files are gone', r.status === 404 && gone.status === 404)
  r = await bela.get('/chat/conversations')
  check('…and it disappears from their list', !r.data.conversations.some((c) => c.id === cid))

  // ── F. Realtime refuses strangers ───────────────────────────────────────
  const anon = await connect(new Client('anon'))
  check('realtime refuses a socket without a session', anon.error === 'unauthorized', anon.error ?? 'connected')
  const evil = await connect(owner, { Origin: 'http://evil.test' })
  check('realtime refuses another website using the user’s cookies', evil.error === 'forbidden', evil.error ?? 'connected')
  for (const s of [amitSock, ownerSock, anon, evil]) s.socket.close()

  const failed = results.filter((x) => !x.ok)
  console.log(`\n${results.length - failed.length}/${results.length} passed`)
  if (failed.length) {
    console.log('FAILED:', failed.map((f) => f.name))
    process.exitCode = 1
  }
}

run().catch((e) => { console.error('CRASH', e); process.exit(1) })
