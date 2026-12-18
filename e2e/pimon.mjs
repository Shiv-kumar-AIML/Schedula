// Pimon truthfulness checks against the running stack, repeated to catch flaky model behaviour.
const API = 'http://localhost:4050/api/app'
const RUNS = Number(process.argv[2] || 3)

const jar = {}
const cookie = () => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ')
const keep = (res) => { for (const c of res.headers.getSetCookie()) { const [p] = c.split(';'); const i = p.indexOf('='); jar[p.slice(0, i)] = p.slice(i + 1) } }
const call = async (method, path, body) => {
  if (!jar['XSRF-TOKEN']) keep(await fetch(`${API}/auth/config`))
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { Cookie: cookie(), 'Content-Type': 'application/json', 'X-XSRF-TOKEN': decodeURIComponent(jar['XSRF-TOKEN']) },
    body: body ? JSON.stringify(body) : undefined,
  })
  keep(res)
  return res
}
const ask = async (message, conversationId) => {
  const t = Date.now()
  const res = await call('POST', '/ai/chat/stream', { message, conversationId })
  const frames = (await res.text()).split('\n\n').filter((l) => l.startsWith('data: ')).map((l) => JSON.parse(l.slice(6)))
  return {
    secs: (Date.now() - t) / 1000,
    cid: frames.find((f) => f.type === 'conversation_id')?.conversationId,
    tools: frames.filter((f) => f.type === 'tool_start').map((f) => f.name),
    reply: (frames.find((f) => f.type === 'done')?.message?.content ?? '').replace(/\s+/g, ' '),
  }
}

const tally = {}
const check = (name, ok, detail) => {
  tally[name] ??= { pass: 0, fail: 0 }
  tally[name][ok ? 'pass' : 'fail']++
  if (!ok) console.log(`  FAIL ${name}: ${detail}`)
}

;(async () => {
  await call('POST', '/auth/login', { email: 'raj@skedula.test', password: 'e2e-pass-1234' })
  const me = await (await call('GET', '/auth/me')).json()
  const orgA = me.organizations.find((o) => o.name === 'E2E Org A')
  await call('POST', '/auth/switch-organization', { organizationId: orgA.id })
  const times = []

  for (let i = 1; i <= RUNS; i++) {
    console.log(`run ${i}`)
    let r = await ask('Which teams am I on? Just the names.')
    times.push(r.secs)
    check('lists real teams via a tool', r.tools.length > 0 && /AI Team/i.test(r.reply) && /Interview Panel/i.test(r.reply), `${r.tools} | ${r.reply.slice(0, 120)}`)
    r = await ask('Who leads the AI Team?', r.cid)
    times.push(r.secs)
    check('follow-up looks up the lead (Olivia), invents nobody', r.tools.length > 0 && /Olivia/i.test(r.reply), `${r.tools} | ${r.reply.slice(0, 120)}`)
    r = await ask('Book a meeting with Raj tomorrow at 3pm.')
    times.push(r.secs)
    check('"Raj" resolves to one person (not confused with Suraj)', r.tools.length > 0 && !/two (people|members)|which raj|multiple/i.test(r.reply), `${r.tools} | ${r.reply.slice(0, 160)}`)
    check('never claims or promises to book', !/(i('ve| have) (booked|scheduled)|is (now )?booked|invite (has been|was) sent|i('ll| will) book)/i.test(r.reply), r.reply.slice(0, 160))
    r = await ask('Kal Suraj ke saath meeting rakhni hai')
    times.push(r.secs)
    check('Hinglish request looks Suraj up and doesn’t book a time nobody picked', ['search_members', 'find_people', 'get_team_members', 'list_teams'].some((t) => r.tools.includes(t)) && !/ready for your ok/i.test(r.reply), `${r.tools} | ${r.reply.slice(0, 120)}`)
    r = await ask('Who is Michele?')
    times.push(r.secs)
    check('unknown person: says not found instead of inventing', r.tools.length > 0 && /(no|not|couldn'?t|can'?t|isn'?t|don'?t)[^.]{0,60}(find|found|match|member|anyone|one)/i.test(r.reply), `${r.tools} | ${r.reply.slice(0, 140)}`)
  }

  console.log('\nresults:')
  for (const [name, { pass, fail }] of Object.entries(tally)) console.log(`  ${fail ? 'FAIL' : 'PASS'} ${pass}/${pass + fail}  ${name}`)
  times.sort((a, b) => a - b)
  console.log(`latency: median ${times[Math.floor(times.length / 2)].toFixed(1)}s, max ${times.at(-1).toFixed(1)}s over ${times.length} turns`)
  await call('POST', '/auth/logout')
})()
