// Small, pure helpers for HR screens. Dates are "YYYY-MM-DD" calendar days (no timezone).

/** Today's calendar day in the viewer's timezone, as YYYY-MM-DD. */
export const todayDay = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const dayNumber = (day: string) => Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))) / 86_400_000

/** Whole days from today to `day` (negative = in the past). */
export const daysUntil = (day: string) => dayNumber(day) - dayNumber(todayDay())

/** "Mon, 4 Jan 2027". */
export const formatDay = (day: string, opts: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString([], { ...opts, timeZone: 'UTC' })

/** "3 yrs 2 mo", "5 mo", "12 days" — how long someone has worked here. */
export const tenure = (joiningDay: string) => {
  const days = -daysUntil(joiningDay)
  if (days < 0) return `starts in ${-days} day${days === -1 ? '' : 's'}`
  if (days === 0) return 'joined today'
  if (days < 31) return `${days} day${days === 1 ? '' : 's'}`
  const [jy, jm, jd] = joiningDay.split('-').map(Number) as [number, number, number]
  const now = new Date()
  let months = (now.getFullYear() - jy) * 12 + (now.getMonth() + 1 - jm) - (now.getDate() < jd ? 1 : 0)
  months = Math.max(months, 1)
  const y = Math.floor(months / 12)
  const m = months % 12
  return [y ? `${y} yr${y > 1 ? 's' : ''}` : '', m ? `${m} mo` : ''].filter(Boolean).join(' ')
}

/** `months` after a day, clamped to the month's end (31 Jan + 1 → 28/29 Feb). */
export const addMonths = (day: string, months: number) => {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  const target = new Date(Date.UTC(y, m - 1 + months, 1))
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate()
  target.setUTCDate(Math.min(d, last))
  return target.toISOString().slice(0, 10)
}

export const copyText = async (text: string) => {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}
