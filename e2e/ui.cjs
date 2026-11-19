// Browser E2E on the running web (4051): every page on desktop and phone, plus the Pimon chat.
const { chromium } = require('playwright')
const S = process.argv[2] || require('path').join(__dirname, 'screenshots')
require('fs').mkdirSync(S, { recursive: true })
const WEB = 'http://localhost:4051'
const results = []
const check = (name, ok, detail = '') => {
  results.push(ok)
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`)
}

;(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
  const errors = []
  const newPage = async (viewport, mobile = false) => {
    const ctx = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1 })
    const page = await ctx.newPage()
    page.on('pageerror', (e) => errors.push(`${page.url()}: ${e.message}`))
    page.on('console', (m) => m.type() === 'error' && !/status of 40[14]/.test(m.text()) && errors.push(`${page.url()}: console ${m.text().slice(0, 140)}`))
    return page
  }
  const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)

  // Public pages, desktop + phone.
  for (const [label, vp, mobile] of [['desktop', { width: 1440, height: 900 }, false], ['phone', { width: 390, height: 844 }, true]]) {
    const p = await newPage(vp, mobile)
    for (const path of ['/', '/sign-in', '/invite/not-a-real-token-aaaaaaaaaaaa']) {
      await p.goto(WEB + path, { waitUntil: 'networkidle' })
      await p.waitForTimeout(1200)
      const ov = await overflow(p)
      check(`${label} ${path} renders with no sideways scroll`, ov <= 0, `overflow ${ov}px`)
    }
    await p.goto(`${WEB}/sign-in`, { waitUntil: 'networkidle' })
    const googleEnabled = await p.getByRole('button', { name: 'Continue with Google' }).isEnabled()
    check(`${label} sign-in: Google button enabled`, googleEnabled)
    await p.goto(`${WEB}/invite/not-a-real-token-aaaaaaaaaaaa`, { waitUntil: 'networkidle' })
    check(`${label} bad invite link shows a clear message`, /Invite not available|isn’t valid|not valid/i.test(await p.locator('body').innerText()))
    if (label === 'phone') await p.screenshot({ path: `${S}/ui-landing-phone.png`, fullPage: false })
    await p.context().close()
  }

  // Signed-in app, desktop.
  const d = await newPage({ width: 1440, height: 900 })
  await d.goto(`${WEB}/sign-in`, { waitUntil: 'networkidle' })
  await d.getByText('Developer sign-in with a password').click()
  await d.fill('#email', 'owner@skedula.test')
  await d.fill('#password', 'e2e-pass-1234')
  await d.getByRole('button', { name: 'Sign in', exact: true }).click()
  await d.waitForURL('**/app', { timeout: 15000 })
  check('dev sign-in lands on /app', true)
  for (const path of ['/app', '/app/teams', '/app/people', '/app/chat', '/app/calendar', '/app/pimon']) {
    await d.goto(WEB + path, { waitUntil: 'networkidle' })
    await d.waitForTimeout(900)
    const text = await d.locator('main').innerText()
    check(`desktop ${path} renders`, text.trim().length > 20 && (await overflow(d)) <= 0)
  }
  await d.goto(`${WEB}/app/teams`, { waitUntil: 'networkidle' })
  check('Teams page shows the owner\'s teams', /AI Team/.test(await d.locator('main').innerText()))
  await d.getByRole('link', { name: /AI Team/ }).click()
  await d.waitForURL('**/app/teams/*')
  await d.waitForTimeout(800)
  check('team page lists members with lead badge', /Lead/.test(await d.locator('main').innerText()))
  await d.goto(`${WEB}/app/people`, { waitUntil: 'networkidle' })
  await d.getByRole('button', { name: 'Invite people' }).click()
  await d.getByRole('button', { name: 'Create invite' }).click()
  check('invite form validates the email before submitting', /valid email/i.test(await d.locator('[role=dialog]').innerText()))
  await d.keyboard.press('Escape')

  // Team chat: the team's channel is there, and a message shows up once sent.
  await d.goto(`${WEB}/app/chat`, { waitUntil: 'networkidle' })
  await d.getByRole('link', { name: /AI Team/ }).first().click()
  await d.waitForURL('**/app/chat/*')
  await d.waitForTimeout(800)
  await d.fill('textarea[aria-label="Message"]', 'Hello team, from the UI suite 👋')
  await d.keyboard.press('Enter')
  await d.waitForTimeout(1200)
  check('chat: a message sent in the team channel appears', /Hello team, from the UI suite/.test(await d.locator('main').innerText()))
  check('chat: the composer stays on screen', await d.locator('textarea[aria-label="Message"]').isVisible())
  await d.screenshot({ path: `${S}/ui-chat.png` })

  // Pimon chat in the UI with the real model.
  await d.goto(`${WEB}/app/pimon`, { waitUntil: 'networkidle' })
  await d.getByRole('button', { name: 'New conversation' }).click()
  await d.fill('textarea[aria-label="Message Pimon"]', 'Who is on the AI Team?')
  await d.keyboard.press('Enter')
  await d.waitForTimeout(1200)
  await d.screenshot({ path: `${S}/ui-pimon-working.png` })
  await d.waitForFunction(() => document.querySelector('[aria-live="polite"]')?.textContent?.trim() === 'Ready', null, { timeout: 60000 })
  await d.waitForTimeout(500)
  const chat = await d.locator('main').innerText()
  check('Pimon UI: answer names the real members', /Olivia/.test(chat) && /Raj/.test(chat), chat.replace(/\s+/g, ' ').slice(-160))
  check('Pimon UI: shows which tools it used', /Looking up teams|Checking the team|Looking up people/.test(chat))
  await d.screenshot({ path: `${S}/ui-pimon-done.png` })
  await d.reload({ waitUntil: 'networkidle' })
  await d.waitForTimeout(800)
  check('conversation appears in the history list after reload', /Who is on the AI Team/.test(await d.locator('aside').last().innerText().catch(() => '')) || /Who is on the AI Team/.test(await d.locator('main').innerText()))

  // Phone: app layout and menu.
  const m = await newPage({ width: 390, height: 844 }, true)
  await m.context().addCookies((await d.context().cookies()).map((c) => ({ ...c })))
  for (const path of ['/app', '/app/teams', '/app/people', '/app/chat', '/app/pimon']) {
    await m.goto(WEB + path, { waitUntil: 'networkidle' })
    await m.waitForTimeout(900)
    check(`phone ${path} fits the screen`, (await overflow(m)) <= 0, `overflow ${await overflow(m)}px`)
  }
  await m.goto(`${WEB}/app`, { waitUntil: 'networkidle' })
  await m.getByRole('button', { name: /Open menu/ }).click()
  await m.waitForTimeout(400)
  check('phone menu opens with navigation and the account menu', (await m.getByRole('link', { name: 'Teams' }).last().isVisible()) && (await m.getByText('owner@skedula.test').last().isVisible()))
  await m.screenshot({ path: `${S}/ui-app-phone-menu.png` })

  // Light/dark toggle, then sign out from the account menu in the sidebar.
  await d.goto(`${WEB}/app`, { waitUntil: 'networkidle' })
  const wasDark = await d.evaluate(() => document.documentElement.classList.contains('dark'))
  await d.locator('aside').first().getByRole('button', { name: /Switch to (light|dark) mode/ }).click()
  check('the theme toggle switches light/dark', (await d.evaluate(() => document.documentElement.classList.contains('dark'))) !== wasDark)
  await d.locator('aside').first().getByText('owner@skedula.test').click()
  await d.getByRole('menuitem', { name: 'Sign out' }).click()
  await d.waitForURL('**/sign-in')
  await d.goto(`${WEB}/app/teams`, { waitUntil: 'networkidle' })
  check('after sign out, app pages send you to sign-in', d.url().endsWith('/sign-in'))

  check('no JavaScript errors on any page', errors.length === 0, errors.slice(0, 5).join(' | '))
  console.log(`\n${results.filter(Boolean).length}/${results.length} passed`)
  await browser.close()
})().catch((e) => {
  console.error('CRASH', e.message)
  process.exit(1)
})
