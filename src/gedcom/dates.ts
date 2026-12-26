import type { FuzzyDate } from '../model/types'

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
const HEBREW: Record<string, string> = {
  TSH: 'Tishrei',
  CSH: 'Cheshvan',
  KSL: 'Kislev',
  TVT: 'Tevet',
  SHV: 'Shevat',
  ADR: 'Adar',
  ADS: 'Adar II',
  NSN: 'Nisan',
  IYR: 'Iyar',
  SVN: 'Sivan',
  TMZ: 'Tammuz',
  AAV: 'Av',
  ELL: 'Elul',
}
const FRENCH: Record<string, string> = {
  VEND: 'Vendémiaire',
  BRUM: 'Brumaire',
  FRIM: 'Frimaire',
  NIVO: 'Nivôse',
  PLUV: 'Pluviôse',
  VENT: 'Ventôse',
  GERM: 'Germinal',
  FLOR: 'Floréal',
  PRAI: 'Prairial',
  MESS: 'Messidor',
  THER: 'Thermidor',
  FRUC: 'Fructidor',
  COMP: 'Complementary',
}

interface Part {
  text: string
  from: number
  to: number
}

const key = (y: number, m: number, d: number) => y * 10000 + m * 100 + d

function parsePart(input: string): Part | undefined {
  let s = input.trim().toUpperCase()
  let calendar = 'GREGORIAN'
  const old = s.match(/^@#D([A-Z ]+)@\s*/)
  if (old) {
    calendar = old[1].trim()
    s = s.slice(old[0].length)
  } else {
    const v7 = s.match(/^(GREGORIAN|JULIAN|HEBREW|FRENCH_R)\s+/)
    if (v7) {
      calendar = v7[1]
      s = s.slice(v7[0].length)
    }
  }
  const bc = /\s*(B\.?C\.?E?\.?|BCE)$/.test(s)
  if (bc) s = s.replace(/\s*(B\.?C\.?E?\.?|BCE)$/, '')

  const m = s.match(/^(?:(?:(\d{1,2})\s+)?([A-Z]{3,4})\.?\s+)?(\d{1,4})(?:\/(\d{2,4}))?$/)
  if (!m) return undefined
  const day = m[1] ? Number(m[1]) : undefined
  const mon = m[2]
  const year = Number(m[3])

  if (calendar === 'HEBREW' || calendar.startsWith('FRENCH')) {
    const hebrew = calendar === 'HEBREW'
    const name = mon ? (hebrew ? HEBREW : FRENCH)[mon] : undefined
    if (mon && !name) return undefined
    // Both calendars start in autumn, so one of their years touches two Gregorian ones.
    const first = hebrew ? year - 3761 : year + 1791
    const text = [day, name, year].filter((x) => x !== undefined).join(' ')
    return {
      text: `${text} (${hebrew ? 'Hebrew' : 'French Republican'})`,
      from: key(first, 1, 1),
      to: key(first + 1, 12, 31),
    }
  }

  const month = mon ? MONTHS.indexOf(mon) + 1 : 0
  if (mon && !month) return undefined
  if (day !== undefined && (day < 1 || day > 31)) return undefined
  const monthName = month ? MONTHS[month - 1][0] + MONTHS[month - 1].slice(1).toLowerCase() : undefined
  const text =
    [day, monthName, m[4] ? `${m[3]}/${m[4]}` : String(year)].filter((x) => x !== undefined).join(' ') +
    (bc ? ' BC' : '') +
    (calendar === 'JULIAN' ? ' (Julian)' : '')
  const y = bc ? -year : year
  // A dual year such as 1699/00 may mean either year.
  const lastYear = m[4] ? y + 1 : y
  return { text, from: key(y, month || 1, day ?? 1), to: key(lastYear, month || 12, day ?? 31) }
}

const MONTHS_IN_HEBREW = [
  ['ינואר'],
  ['פברואר'],
  ['מרץ', 'מרס'],
  ['אפריל'],
  ['מאי'],
  ['יוני'],
  ['יולי'],
  ['אוגוסט'],
  ['ספטמבר'],
  ['אוקטובר'],
  ['נובמבר'],
  ['דצמבר'],
]

/**
 * Rewrites a Gregorian date written in Hebrew ("20 בינו' 1938", "בין 2 ביוני 1981 ו-3 ביוני 1981")
 * as GEDCOM. Words it does not know stay as they are, so the date is then kept as written.
 */
function fromHebrew(s: string): string {
  return s
    .replace(/[\u0591-\u05c7\u200e\u200f]/g, '')
    .replace(/^(?:בערך|בסביבות|סביב|משוער)\s+/, 'ABT ')
    .replace(/^לפני\s+/, 'BEF ')
    .replace(/^אחרי\s+/, 'AFT ')
    .replace(/^בין\s+(.+?)\s+(?:ו\s*[-־–]?\s*|לבין\s+)(?=\d)/, 'BET $1 AND ')
    .replace(/^ב\s*[-־–]\s*(?=\d)/, '')
    .replace(/ב?([א-ת]{3,})['’׳.]?/g, (word, name: string) => {
      const i = MONTHS_IN_HEBREW.findIndex((names) => names.some((n) => n.startsWith(name)))
      return i < 0 ? word : MONTHS[i]
    })
}

export function parseDate(rawInput: string): FuzzyDate {
  const raw = rawInput.trim()
  const spaced = raw.replace(/\s+/g, ' ')
  const s = /[א-ת]/.test(spaced) ? fromHebrew(spaced) : spaced
  const unparsed: FuzzyDate = { raw, text: raw.replace(/^\((.*)\)$/, '$1'), kind: 'unparsed' }

  let m = s.match(/^BET\.?\s+(.+?)\s+AND\s+(.+)$/i)
  if (m) {
    const a = parsePart(m[1]),
      b = parsePart(m[2])
    return a && b ? { raw, text: `${a.text} – ${b.text}`, from: a.from, to: b.to, kind: 'between' } : unparsed
  }
  m = s.match(/^FROM\s+(.+?)\s+TO\s+(.+)$/i)
  if (m) {
    const a = parsePart(m[1]),
      b = parsePart(m[2])
    return a && b ? { raw, text: `${a.text} – ${b.text}`, from: a.from, to: b.to, kind: 'period' } : unparsed
  }
  m = s.match(/^(ABT|ABOUT|CAL|EST|CIRCA|CA?|BEF|BEFORE|AFT|AFTER|FROM|TO|INT)\.?\s+(.+)$/i)
  if (m) {
    const q = m[1].toUpperCase()
    const p = parsePart(m[2].replace(/\s*\(.*\)$/, ''))
    if (!p) return unparsed
    if (q.startsWith('BEF'))
      return { raw, text: `before ${p.text}`, from: p.from, to: p.from, kind: 'before' }
    if (q.startsWith('AFT')) return { raw, text: `after ${p.text}`, from: p.to, to: p.to, kind: 'after' }
    if (q === 'FROM') return { raw, text: `from ${p.text}`, from: p.from, to: p.to, kind: 'period' }
    if (q === 'TO') return { raw, text: `until ${p.text}`, from: p.from, to: p.to, kind: 'period' }
    return { raw, text: `c. ${p.text}`, from: p.from, to: p.to, kind: 'about' }
  }
  const p = parsePart(s)
  return p ? { raw, ...p, kind: 'exact' } : unparsed
}

/** Year for compact labels: "1835", "c. 1835", "bef. 1700". Undefined when unknown. */
export function yearLabel(d?: FuzzyDate): string | undefined {
  if (d?.from === undefined) return undefined
  const year = (n: number) => {
    const y = Math.floor(n / 10000)
    return y < 0 ? `${-y} BC` : String(y)
  }
  const a = year(d.from),
    b = year(d.to ?? d.from)
  if (d.kind === 'before') return `bef. ${a}`
  if (d.kind === 'after') return `aft. ${a}`
  if (d.kind === 'about' || a !== b) return `c. ${a}`
  return a
}

export function lifespan(birth?: FuzzyDate, death?: FuzzyDate, deceased = false): string {
  const b = yearLabel(birth),
    d = yearLabel(death)
  if (b && d) return `${b} – ${d}`
  if (b) return deceased ? `${b} – ?` : `Born ${b}`
  if (d) return `Died ${d}`
  return ''
}

const WORDS: Record<string, string> = {
  between: 'BET',
  bet: 'BET',
  and: 'AND',
  about: 'ABT',
  abt: 'ABT',
  around: 'ABT',
  circa: 'ABT',
  ca: 'ABT',
  c: 'ABT',
  before: 'BEF',
  bef: 'BEF',
  after: 'AFT',
  aft: 'AFT',
  from: 'FROM',
  to: 'TO',
  until: 'TO',
}
const FULL_MONTHS =
  'january february march april may june july august september october november december'.split(' ')

/** A date from the file, in words that are natural to edit: "BET 1675 AND 1680" → "between 1675 and 1680" */
export function dateForInput(raw: string): string {
  const d = parseDate(raw)
  if (d.kind === 'unparsed') return d.text
  const back: Record<string, string> = {
    BET: 'between',
    AND: 'and',
    ABT: 'about',
    BEF: 'before',
    AFT: 'after',
    FROM: 'from',
    TO: 'to',
  }
  return raw
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[A-Z]+/gi, (w) => {
      const up = w.toUpperCase()
      return back[up] ?? (MONTHS.includes(up) ? up[0] + up.slice(1).toLowerCase() : w)
    })
}

export interface DateInput {
  /** What to write in the file */
  gedcom: string
  /** How it will be shown */
  text: string
  understood: boolean
  /** Digits only, where the day and the month could be either way round */
  ambiguous: boolean
}

/** Reads a date someone typed. Anything that is not clearly a date is kept as their own words. */
export function readDateInput(input: string): DateInput {
  const typed = input.trim().replace(/\s+/g, ' ')
  let ambiguous = false
  const date = (d: number, m: number, y: string) => `${d} ${MONTHS[m - 1]} ${y}`
  const s = (/[א-ת]/.test(typed) ? fromHebrew(typed) : typed)
    .replace(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g, (all, y: string, m: string, d: string) =>
      Number(m) >= 1 && Number(m) <= 12 ? date(Number(d), Number(m), y) : all,
    )
    .replace(/\b(\d{1,2})([./-])(\d{1,2})\2(\d{4})\b/g, (all, a: string, _, b: string, y: string) => {
      const [x, z] = [Number(a), Number(b)]
      if (!x || !z || (x > 12 && z > 12)) return all
      if (x > 12 || x === z) return date(x, z, y)
      if (z > 12) return date(z, x, y)
      ambiguous = true
      return all
    })
    .replace(/\p{L}+\.?/gu, (word) => {
      const w = word.toLowerCase().replace(/\.$/, '')
      const month = w.length >= 3 ? FULL_MONTHS.findIndex((m) => m.startsWith(w)) : -1
      return month >= 0 ? MONTHS[month] : (WORDS[w] ?? word)
    })
    .replace(new RegExp(`\\b(${MONTHS.join('|')}) (\\d{1,2}),? (\\d{3,4})\\b`, 'g'), '$2 $1 $3')
    .replace(/^(\d{3,4})\s*[-–]\s*(\d{4})$/, 'BET $1 AND $2')
  const d = parseDate(s)
  const realDays = [...s.matchAll(/(\d{1,2}) ([A-Z]{3}) (\d{1,4})/g)].every(([, day, mon, year]) => {
    const m = MONTHS.indexOf(mon)
    if (m < 0) return true
    const leap = Number(year) % 4 === 0
    return Number(day) <= [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m]
  })
  if (d.kind !== 'unparsed' && realDays)
    return { gedcom: s, text: d.text, understood: true, ambiguous: false }
  const words = typed.replace(/^\((.*)\)$/, '$1')
  return { gedcom: `(${words})`, text: words, understood: false, ambiguous }
}
