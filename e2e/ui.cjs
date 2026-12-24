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
  // Against the screen, not window.innerWidth: a phone zooms out to fit a page that is too wide.
  const overflow = (page) => page.evaluate((w) => document.documentElement.scrollWidth - w, page.viewportSize().width)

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
  for (const path of ['/app', '/app/teams', '/app/people', '/app/chat', '/app/calendar', '/app/pimon', '/app/leave']) {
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
  // People: directory, org chart and Add employee (HR). Roles and plain invites are in Settings.
  await d.goto(`${WEB}/app/people`, { waitUntil: 'networkidle' })
  await d.getByRole('tab', { name: 'Directory' }).click()
  await d.waitForTimeout(500)
  check('people: the directory lists the company', /Olivia/.test(await d.locator('main').innerText()))
  await d.getByRole('tab', { name: 'Org chart' }).click()
  await d.waitForTimeout(300)
  check('people: the org chart renders', /Olivia/.test(await d.locator('main').innerText()))
  await d.getByRole('button', { name: 'Add employee' }).click()
  await d.getByRole('button', { name: 'Add and get invite link' }).waitFor({ timeout: 8000 })
  await d.getByRole('button', { name: 'Add and get invite link' }).click()
  const addText = await d.locator('[role=dialog]').innerText()
  check('add employee validates name and work email before submitting', /first name/i.test(addText) && /work email/i.test(addText))
  await d.keyboard.press('Escape')
  check('people: Access moved to Settings', (await d.getByRole('tab', { name: 'Access' }).count()) === 0 && (await d.getByRole('link', { name: /Roles & access/ }).count()) === 1)

  // Settings (docs/17_SETTINGS.md): the owner sees You and Company.
  await d.goto(`${WEB}/app/settings`, { waitUntil: 'networkidle' })
  const nav = d.locator('nav[aria-label="Settings"]')
  const navText = await nav.innerText()
  check('settings: the owner sees You and Company sections', /Profile/.test(navText) && /Notifications/.test(navText) && /Company details/.test(navText) && /Ownership & closing/.test(navText))
  check('settings: Profile opens first with your name', (await d.locator('#me-first').inputValue()) === 'Olivia')
  await nav.getByRole('link', { name: 'Roles & access' }).click()
  await d.getByRole('button', { name: 'Invite by link' }).click()
  await d.getByRole('button', { name: 'Create invite' }).click()
  check('invite form validates the email before submitting', /valid email/i.test(await d.locator('[role=dialog]').innerText()))
  await d.keyboard.press('Escape')
  await nav.getByRole('link', { name: 'Notifications' }).click()
  const comments = d.getByRole('switch', { name: 'Comments on your tasks: pop-up' })
  await comments.waitFor({ timeout: 8000 })
  const before = await comments.getAttribute('aria-checked')
  await comments.click()
  await d.waitForTimeout(600)
  await d.reload({ waitUntil: 'networkidle' })
  const after = await d.getByRole('switch', { name: 'Comments on your tasks: pop-up' }).getAttribute('aria-checked')
  check('settings: a notification switch is saved', before !== after)
  await d.getByRole('switch', { name: 'Comments on your tasks: pop-up' }).click()
  await d.waitForTimeout(400)
  check('settings: a task given to you can’t be silenced', await d.getByRole('switch', { name: 'A task is given to you: in the bell' }).isDisabled())
  await nav.getByRole('link', { name: 'Sign-in & security' }).click()
  await d.getByText('This device').waitFor({ timeout: 8000 })
  check('settings: this device is listed', true)
  await nav.getByRole('link', { name: 'Ownership & closing' }).click()
  await d.getByRole('button', { name: 'Close company' }).click()
  check('settings: closing asks for the company name', await d.getByRole('dialog').getByRole('button', { name: 'Close the company' }).isDisabled())
  await d.keyboard.press('Escape')

  // Leave policy (Settings) and the Leave page (docs/18_LEAVE.md).
  await d.goto(`${WEB}/app/settings/leave`, { waitUntil: 'networkidle' })
  await d.getByRole('button', { name: 'Add leave type' }).click()
  const preset = d.getByRole('button', { name: 'Casual leave', exact: true })
  if (await preset.isEnabled()) {
    await preset.click()
    await d.getByRole('dialog').getByRole('button', { name: 'Add leave type' }).click()
    await d.getByRole('dialog').waitFor({ state: 'detached', timeout: 8000 }).catch(() => {})
  }
  const policy = await d.locator('main').innerText()
  check('leave policy: HR adds Casual leave from a preset, rules shown in words', /Casual leave/.test(policy) && /Weekends in between count/.test(policy) && /Max 2 per month/.test(policy), policy.replace(/\s+/g, ' ').slice(0, 300))
  await d.goto(`${WEB}/app/leave`, { waitUntil: 'networkidle' })
  await d.waitForTimeout(800)
  check('leave: the balance card shows Casual leave', /Casual leave/.test(await d.locator('main').innerText()))
  await d.getByRole('button', { name: 'Apply', exact: true }).first().click()
  const wed = (() => { const x = new Date(); x.setDate(x.getDate() + 14); while (x.getDay() !== 3) x.setDate(x.getDate() + 1); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}` })()
  await d.fill('#leave-start', wed)
  await d.waitForTimeout(1200)
  const quoteText = await d.getByRole('dialog').innerText()
  check('leave: the apply dialog counts the days live (from the API)', /1 day of Casual leave/.test(quoteText), quoteText.replace(/\s+/g, ' ').slice(0, 300))
  await d.keyboard.press('Escape')

  // A regular member (Raj in E2E Org A) gets only the You group (D38).
  const r = await newPage({ width: 1280, height: 900 })
  await r.goto(`${WEB}/sign-in`, { waitUntil: 'networkidle' })
  await r.getByText('Developer sign-in with a password').click()
  await r.fill('#email', 'raj@skedula.test')
  await r.fill('#password', 'e2e-pass-1234')
  await r.click('button[type=submit]')
  await r.waitForURL('**/app**')
  const switcher = r.locator('aside').first().getByRole('button', { name: /Owner|Member|Admin|Manager|HR/ }).first()
  if (!/E2E Org A/.test(await switcher.innerText())) {
    await switcher.click()
    await r.getByRole('menuitem', { name: /E2E Org A/ }).click()
    await r.waitForTimeout(1500)
  }
  await r.goto(`${WEB}/app/settings/company`, { waitUntil: 'networkidle' })
  const memberNav = await r.locator('nav[aria-label="Settings"]').innerText()
  check('settings: a member sees only their own sections', /Profile/.test(memberNav) && !/General|Danger zone|People & roles|Leave policy/.test(memberNav), memberNav.replace(/\s+/g, ' '))
  check('settings: a member is sent away from company settings', r.url().endsWith('/app/settings'))
  await r.context().close()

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
  // History is hidden behind a button; start a fresh conversation from it.
  await d.getByRole('button', { name: 'Conversation history' }).click()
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
  check('the history is hidden until asked for', (await d.locator('nav[aria-label="Pimon conversations"]').count()) === 0)
  await d.getByRole('button', { name: 'Conversation history' }).click()
  await d.waitForTimeout(500)
  check('conversation appears in the history after reload', /Who is on the AI Team/.test(await d.locator('nav[aria-label="Pimon conversations"]').innerText().catch(() => '')))
  await d.keyboard.press('Escape')

  // Calendar view. No real calendar is connected in E2E, so the provider's answer is stubbed in
  // this browser only: one meeting today (UTC) and one all-day event.
  {
    const today = new Date().toISOString().slice(0, 10)
    const event = { id: 'e1', title: 'UI suite review', allDay: false, start: `${today}T10:00:00.000Z`, end: `${today}T11:00:00.000Z`, location: 'Room 2', joinUrl: 'https://meet.example/x', webUrl: 'https://calendar.example/e1', tentative: false }
    const offsite = { id: 'e2', title: 'UI suite offsite', allDay: true, start: today, end: today, location: null, joinUrl: null, webUrl: null, tentative: false }
    await d.route('**/api/app/calendar/me', (r) => r.fulfill({ json: { calendar: { status: 'connected', provider: 'GOOGLE', email: 'x@skedula.test' }, workingHours: { days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00' }, timeZone: 'UTC' } }))
    await d.route('**/api/app/calendar/events?**', (r) => r.fulfill({ json: { status: 'connected', provider: 'GOOGLE', timeZone: 'UTC', range: {}, events: [event, offsite] } }))
    await d.evaluate(() => { try { localStorage.setItem('skedula.calendarView', 'week') } catch {} })
    await d.goto(`${WEB}/app/calendar`, { waitUntil: 'networkidle' })
    check('calendar: your meetings show in the week', (await d.getByRole('button', { name: /^UI suite review/ }).count()) > 0 && /UI suite offsite/.test(await d.locator('main').innerText()))
    await d.getByRole('button', { name: /^UI suite review/ }).first().click()
    await d.getByRole('dialog').waitFor().catch(() => {})
    check('calendar: a meeting opens with its time, place and links', /Room 2/.test(await d.getByRole('dialog').innerText()) && (await d.getByRole('dialog').locator('a[href="https://meet.example/x"]', { hasText: 'Join call' }).count()) === 1)
    await d.keyboard.press('Escape')
    check('calendar: Today and the filters list the meeting', /Today[\s\S]*UI suite review/.test(await d.locator('aside[aria-label="Calendar side panel"]').innerText()))
    await d.getByRole('radio', { name: /All-day/ }).click()
    check('calendar: filtering to all-day hides the meeting', (await d.getByRole('button', { name: /^UI suite review/ }).count()) === 0)
    await d.getByRole('radio', { name: /All events/ }).click()
    await d.getByRole('button', { name: 'Month', exact: true }).click()
    // The month loads a wider range: wait for it instead of counting the instant after the click.
    const monthChip = await d.getByRole('button', { name: /^UI suite review/ }).first().waitFor({ timeout: 8000 }).then(() => true, () => false)
    check('calendar: month view lists the meeting', monthChip)
    check('calendar: Find a time sits beside the calendar', await d.locator('section[aria-label="Find a time"]').getByRole('button', { name: /Find times/ }).isVisible())
    await d.getByRole('button', { name: /Calendar settings/ }).click()
    await d.locator('[role=dialog]').getByText(/save working hours/i).waitFor({ timeout: 5000 }).catch(() => {})
    check('calendar: settings open in a side sheet', /working hours/i.test(await d.locator('[role=dialog]').innerText().catch(() => '')))
    await d.keyboard.press('Escape')
    await d.unrouteAll({ behavior: 'ignoreErrors' })

    // Add busy time through the real dialog and API, then remove it.
    await d.goto(`${WEB}/app/calendar`, { waitUntil: 'networkidle' })
    await d.getByRole('button', { name: 'New event' }).click()
    await d.getByRole('radio', { name: /Busy time/ }).click()
    await d.getByRole('button', { name: 'Add', exact: true }).click()
    check('calendar: the new-event form asks for a title before saving', /Give it a title/.test(await d.getByRole('dialog').innerText()))
    await d.fill('#entry-title', 'UI suite focus')
    await d.getByRole('button', { name: 'Add', exact: true }).click()
    await d.getByRole('button', { name: /^UI suite focus/ }).first().waitFor({ timeout: 8000 }).catch(() => {})
    check('calendar: busy time added from the dialog shows on the calendar', (await d.getByRole('button', { name: /^UI suite focus/ }).count()) > 0)
    await d.getByRole('button', { name: /^UI suite focus/ }).first().click()
    await d.getByRole('button', { name: 'Edit' }).click()
    await d.getByRole('button', { name: 'Remove' }).click()
    await d.getByRole('button', { name: 'Yes, remove' }).click()
    await d.waitForTimeout(800)
    check('calendar: you can remove what you added', (await d.getByRole('button', { name: /^UI suite focus/ }).count()) === 0)
  }

  // Phone: app layout and menu.
  const m = await newPage({ width: 390, height: 844 }, true)
  await m.context().addCookies((await d.context().cookies()).map((c) => ({ ...c })))
  // Comfortable to read and to press (D49): no text under 13px (initials in a face aside), and
  // buttons and tabs at least 36px high on a touch screen.
  const uncomfortable = (page) =>
    page.evaluate(() => {
      const out = []
      for (const e of document.querySelectorAll('main *')) {
        if (!e.offsetParent) continue
        const own = [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).join('').trim()
        if (own.length > 2 && parseFloat(getComputedStyle(e).fontSize) < 13) out.push(`small text “${own.slice(0, 30)}”`)
        if (e.matches('[data-slot=button], [role=tab]') && e.getBoundingClientRect().height < 36) out.push(`small button “${(e.getAttribute('aria-label') || e.textContent).trim().slice(0, 30)}”`)
      }
      return [...new Set(out)]
    })
  for (const path of ['/app', '/app/teams', '/app/people', '/app/chat', '/app/pimon', '/app/meetings', '/app/calendar', '/app/tasks', '/app/settings', '/app/settings/notifications', '/app/settings/roles', '/app/leave', '/app/settings/leave']) {
    await m.goto(WEB + path, { waitUntil: 'networkidle' })
    await m.waitForTimeout(600)
    const bad = await uncomfortable(m)
    check(`phone ${path} fits the screen, easy to read and press`, (await overflow(m)) <= 0 && bad.length === 0, `overflow ${await overflow(m)}px ${bad.slice(0, 5).join(', ')}`)
  }
  await m.goto(`${WEB}/app`, { waitUntil: 'networkidle' })
  const bar = m.getByRole('navigation', { name: 'Quick menu' })
  await bar.getByRole('link', { name: 'Tasks' }).click()
  await m.getByRole('heading', { name: 'Tasks', exact: true }).waitFor({ timeout: 8000 })
  check('phone: everyday pages are one tap away in the bottom bar', m.url().endsWith('/app/tasks') && (await bar.getByRole('link').count()) === 5)
  // People → Message → the chat with that person, which uses the whole screen (no bottom bar).
  await m.goto(`${WEB}/app/people`, { waitUntil: 'networkidle' })
  await m.getByRole('button', { name: /^Message / }).locator('visible=true').first().click()
  await m.waitForURL('**/app/chat/*', { timeout: 8000 }).catch(() => {})
  await m.locator('textarea[aria-label="Message"]').waitFor({ timeout: 8000 }).catch(() => {})
  check('phone: message a colleague straight from People', /\/app\/chat\/[0-9a-f-]+/.test(m.url()) && (await m.locator('textarea[aria-label="Message"]').isVisible()) && (await bar.count()) === 0, m.url())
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
