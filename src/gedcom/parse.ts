import type {
  Citation,
  Family,
  FamilyTree,
  LifeEvent,
  Media,
  ParentLink,
  Person,
  PersonName,
  Source,
} from '../model/types'
import { isImage, isOnline } from '../media/kind'
import { parseDate } from './dates'

interface Node {
  tag: string
  id?: string
  value: string
  children: Node[]
}

export const PERSON_EVENTS: Record<string, string> = {
  BIRT: 'Birth',
  CHR: 'Christening',
  BAPM: 'Baptism',
  DEAT: 'Death',
  BURI: 'Burial',
  CREM: 'Cremation',
  ADOP: 'Adoption',
  BARM: 'Bar mitzvah',
  BASM: 'Bat mitzvah',
  BLES: 'Blessing',
  CHRA: 'Adult christening',
  CONF: 'Confirmation',
  FCOM: 'First communion',
  ORDN: 'Ordination',
  NATU: 'Naturalization',
  EMIG: 'Emigration',
  IMMI: 'Immigration',
  CENS: 'Census',
  PROB: 'Probate',
  WILL: 'Will',
  GRAD: 'Graduation',
  RETI: 'Retirement',
  OCCU: 'Occupation',
  RESI: 'Residence',
  EDUC: 'Education',
  RELI: 'Religion',
  NATI: 'Nationality',
  TITL: 'Title',
  CAST: 'Caste',
  DSCR: 'Description',
  PROP: 'Property',
  NCHI: 'Number of children',
  NMR: 'Number of marriages',
  EVEN: 'Event',
  FACT: 'Fact',
}
export const FAMILY_EVENTS: Record<string, string> = {
  MARR: 'Marriage',
  DIV: 'Divorce',
  DIVF: 'Divorce filed',
  ENGA: 'Engagement',
  MARB: 'Marriage banns',
  MARC: 'Marriage contract',
  MARL: 'Marriage license',
  MARS: 'Marriage settlement',
  ANUL: 'Annulment',
  CENS: 'Census',
  RESI: 'Residence',
  EVEN: 'Event',
  FACT: 'Fact',
}
const NOT_SHOWN: Record<string, string> = {
  CHAN: 'Edit history',
  CREA: 'Edit history',
  REFN: 'Reference numbers',
  RIN: 'Reference numbers',
  _UID: 'Reference numbers',
  UID: 'Reference numbers',
  EXID: 'Reference numbers',
  AFN: 'Reference numbers',
  RFN: 'Reference numbers',
  _UPD: 'Edit history',
  ASSO: 'Associated people',
  SUBM: 'Submitter details',
  SUBN: 'Submitter details',
  RESN: 'Privacy restrictions',
  BAPL: 'LDS ordinances',
  CONL: 'LDS ordinances',
  ENDL: 'LDS ordinances',
  SLGC: 'LDS ordinances',
  SLGS: 'LDS ordinances',
}

export class GedcomError extends Error {}

export function parseGedcom(text: string, encoding = 'UTF-8', encodingGuessed = false): FamilyTree {
  const warnings = new Map<string, { count: number; examples: string[] }>()
  const warn = (label: string, example?: string) => {
    const w = warnings.get(label) ?? { count: 0, examples: [] }
    w.count++
    if (example && w.examples.length < 5) w.examples.push(example.slice(0, 120))
    warnings.set(label, w)
  }
  const notShown = new Map<string, number>()
  const skip = (tag: string) => {
    const label = NOT_SHOWN[tag] ?? (tag.startsWith('_') ? `Custom field ${tag}` : `Field ${tag}`)
    notShown.set(label, (notShown.get(label) ?? 0) + 1)
  }

  const records = readRecords(text, warn)
  if (!records.some((r) => r.tag === 'HEAD') && !records.some((r) => r.tag === 'INDI')) {
    throw new GedcomError(
      'This does not look like a GEDCOM file. Export your tree as GEDCOM (.ged) and try again.',
    )
  }
  for (const line of text.includes('\ufffd') ? text.split(/\r\n|\n|\r/) : []) {
    if (line.includes('\ufffd')) warn('Lines with letters that are damaged in the file', line)
  }
  if (encodingGuessed)
    warn('Text encoding was not stated clearly. Check that accented names look right', encoding)

  const noteRecords = new Map<string, string>()
  const repos = new Map<string, string>()
  const mediaRecords = new Map<string, Node>()
  for (const r of records) {
    if (r.id && (r.tag === 'NOTE' || r.tag === 'SNOTE')) noteRecords.set(r.id, r.value)
    if (r.id && r.tag === 'OBJE') mediaRecords.set(r.id, r)
    if (r.id && r.tag === 'REPO') repos.set(r.id, child(r, 'NAME')?.value ?? '')
  }

  const readNote = (n: Node): string[] => {
    const ref = pointer(n.value)
    if (!ref) return n.value.trim() ? [cleanText(n.value)] : []
    const found = noteRecords.get(ref)
    if (found === undefined) warn('Notes that point to a missing record', ref)
    return found?.trim() ? [cleanText(found)] : []
  }

  const head = records.find((r) => r.tag === 'HEAD')
  const version = head && child(head, 'GEDC') && child(child(head, 'GEDC')!, 'VERS')?.value.trim()
  const files = new Set<string>()
  const filesOf = (record: Node, link: number): Media[] =>
    kids(record, 'FILE').flatMap((f) => {
      const file = readPath(f.value, !!version?.startsWith('7'))
      if (!file) return []
      files.add(file)
      // The title and format are below the file in records, and beside it in most other places.
      const read = (tag: string) => cleanText((child(f, tag) ?? child(record, tag))?.value ?? '') || undefined
      return { file, title: read('TITL'), format: read('FORM'), link }
    })
  const readMedia = (owner: Node): Media[] =>
    kids(owner, 'OBJE').flatMap((n, link) => {
      const ref = pointer(n.value)
      const record = ref ? mediaRecords.get(ref) : n
      if (!record) warn('Photos and documents that point to a missing record', ref)
      return record ? filesOf(record, link) : []
    })
  // Also counts files that nothing in the tree uses
  for (const r of mediaRecords.values()) filesOf(r, 0)

  /** A photo marked as the main one, or else the first. A mark on the person beats one on a shared photo. */
  const pickPhoto = (owner: Node, media: Media[]) => {
    const links = kids(owner, 'OBJE')
    const says = (n: Node | undefined, tag: string) => !!n && /^y/i.test(child(n, tag)?.value.trim() ?? '')
    const rank = ({ link }: Media) => {
      const n = links[link]
      const record = mediaRecords.get(pointer(n.value) ?? '')
      if (says(n, '_PRIM')) return 3
      if (says(record, '_PRIM')) return 2
      return says(n, '_PERSONALPHOTO') || says(record, '_PERSONALPHOTO') ? 1 : 0
    }
    return media.filter(isImage).sort((a, b) => rank(b) - rank(a))[0]
  }

  const readCitation = (n: Node): Citation => {
    const ref = pointer(n.value)
    const data = child(n, 'DATA')
    const quality = child(n, 'QUAY')?.value.trim()
    const texts = [...kids(n, 'TEXT'), ...(data ? kids(data, 'TEXT') : [])].map((t) => cleanText(t.value))
    for (const c of n.children)
      if (!['PAGE', 'DATA', 'QUAY', 'TEXT', 'EVEN', 'OBJE'].includes(c.tag)) skip(c.tag)
    return {
      sourceId: ref,
      title: ref ? undefined : cleanText(n.value) || undefined,
      page: child(n, 'PAGE')?.value.trim() || undefined,
      text: texts.join('\n') || undefined,
      quality: quality && /^[0-3]$/.test(quality) ? (Number(quality) as 0 | 1 | 2 | 3) : undefined,
      media: readMedia(n),
    }
  }

  let eventCount = 0
  const places = new Set<string>()
  const readEvent = (n: Node, labels: Record<string, string>): LifeEvent => {
    eventCount++
    const event: LifeEvent = {
      type: n.tag,
      label: labels[n.tag],
      notes: [],
      citations: [],
      media: readMedia(n),
    }
    const details: string[] = []
    if (n.value && n.value.trim() !== 'Y') details.push(cleanText(n.value))
    for (const c of n.children) {
      const value = c.value.trim()
      switch (c.tag) {
        case 'DATE': {
          if (!value) break
          event.date = parseDate(value)
          if (event.date.kind === 'unparsed')
            warn('Dates kept as written because they could not be understood', value)
          break
        }
        case 'PLAC': {
          if (!value) break
          event.place = value
            .split(',')
            .map((p) => p.trim())
            .filter(Boolean)
            .join(', ')
          places.add(event.place)
          break
        }
        case 'TYPE':
          if (!value) break
          if (n.tag === 'EVEN' || n.tag === 'FACT') event.label = value
          else details.unshift(value)
          break
        case 'NOTE':
        case 'SNOTE':
          event.notes.push(...readNote(c))
          break
        case 'SOUR':
          event.citations.push(readCitation(c))
          break
        case 'CAUS':
          if (value) details.push(`Cause: ${value}`)
          break
        case 'AGE':
          if (value) details.push(`Age ${value}`)
          break
        case 'AGNC':
          if (value) details.push(value)
          break
        case 'ADDR':
          if (value) details.push(cleanText(value).replace(/\n/g, ', '))
          break
        case 'FAMC':
        case 'HUSB':
        case 'WIFE':
        case 'OBJE':
          break
        default:
          skip(c.tag)
      }
    }
    event.detail = details.join(' · ') || undefined
    return event
  }

  const people = new Map<string, Person>()
  const families = new Map<string, Family>()
  const sources = new Map<string, Source>()

  for (const r of records) {
    if (r.tag === 'INDI') {
      if (!r.id) {
        warn('People without an ID were skipped', child(r, 'NAME')?.value)
        continue
      }
      if (people.has(r.id)) {
        warn('Repeated person IDs; the first was kept', r.id)
        continue
      }
      const names: PersonName[] = []
      const parentLinks: ParentLink[] = []
      const p: Person = {
        id: r.id,
        name: { full: '', given: '', surname: '' },
        otherNames: [],
        sex: 'U',
        events: [],
        parentLinks,
        spouseFamilyIds: [],
        notes: [],
        citations: [],
        media: readMedia(r),
        isDeceased: false,
      }
      for (const c of r.children) {
        if (c.tag === 'NAME') {
          const name = readName(c)
          // The first name is the main one, whatever its type.
          if (names.length && isMarriedName(c)) name.kind = 'married'
          names.push(name, ...readOtherSurnames(c))
        } else if (c.tag === 'SEX')
          p.sex = /^[MF]/i.test(c.value.trim()) ? (c.value.trim()[0].toUpperCase() as 'M' | 'F') : 'U'
        else if (c.tag === 'FAMC') {
          const familyId = pointer(c.value)
          if (familyId)
            parentLinks.push({
              familyId,
              pedigree: child(c, 'PEDI')?.value.trim().toLowerCase() || undefined,
            })
        } else if (c.tag === 'FAMS') {
          const id = pointer(c.value)
          if (id) p.spouseFamilyIds.push(id)
        } else if (c.tag === 'NOTE' || c.tag === 'SNOTE') p.notes.push(...readNote(c))
        else if (c.tag === 'SOUR') p.citations.push(readCitation(c))
        else if (PERSON_EVENTS[c.tag]) p.events.push(readEvent(c, PERSON_EVENTS))
        else if (c.tag !== 'OBJE') skip(c.tag)
      }
      p.photo = pickPhoto(r, p.media)
      // People are shown by their married name; the name they were born with comes right after it.
      const married = names.findIndex((n) => n.kind === 'married')
      if (married > 0) {
        const birth = names[0]
        const [name] = names.splice(married, 1)
        names.unshift({ ...name, nickname: name.nickname ?? birth.nickname })
        // Only a first name is already part of the married name.
        if (birth.surname) birth.kind = 'birth'
        else names.splice(1, 1)
      }
      p.name = names[0] ?? { full: 'Unknown', given: '', surname: '' }
      p.otherNames = names.filter((n, i) => names.findIndex((x) => x.full === n.full) === i && i > 0)
      p.birth = pick(p.events, ['BIRT', 'CHR', 'BAPM'])
      p.death = pick(p.events, ['DEAT', 'BURI', 'CREM'])
      p.isDeceased = p.events.some((e) => ['DEAT', 'BURI', 'CREM'].includes(e.type))
      people.set(p.id, p)
    } else if (r.tag === 'FAM') {
      if (!r.id) {
        warn('Families without an ID were skipped')
        continue
      }
      if (families.has(r.id)) {
        warn('Repeated family IDs; the first was kept', r.id)
        continue
      }
      const f: Family = { id: r.id, childIds: [], events: [], notes: [], citations: [], media: readMedia(r) }
      for (const c of r.children) {
        const ref = pointer(c.value)
        if (c.tag === 'HUSB' || c.tag === 'WIFE') {
          if (!ref) continue
          // Same-sex couples may be written as two HUSB or two WIFE lines.
          const slot = c.tag === 'HUSB' ? 'husbandId' : 'wifeId'
          const other = c.tag === 'HUSB' ? 'wifeId' : 'husbandId'
          if (!f[slot]) f[slot] = ref
          else if (!f[other]) f[other] = ref
          else warn('Families with more than two partners', r.id)
        } else if (c.tag === 'CHIL') {
          if (ref && !f.childIds.includes(ref)) f.childIds.push(ref)
        } else if (c.tag === 'NOTE' || c.tag === 'SNOTE') f.notes.push(...readNote(c))
        else if (c.tag === 'SOUR') f.citations.push(readCitation(c))
        else if (FAMILY_EVENTS[c.tag]) f.events.push(readEvent(c, FAMILY_EVENTS))
        else if (c.tag !== 'NCHI' && c.tag !== 'OBJE') skip(c.tag)
      }
      families.set(f.id, f)
    } else if (r.tag === 'SOUR' && r.id) {
      const repoRef = pointer(child(r, 'REPO')?.value ?? '')
      sources.set(r.id, {
        id: r.id,
        title:
          cleanText(child(r, 'TITL')?.value ?? '') ||
          cleanText(child(r, 'ABBR')?.value ?? '') ||
          'Untitled source',
        author: cleanText(child(r, 'AUTH')?.value ?? '') || undefined,
        publication: cleanText(child(r, 'PUBL')?.value ?? '') || undefined,
        repository: (repoRef && repos.get(repoRef)) || undefined,
        text: cleanText(child(r, 'TEXT')?.value ?? '') || undefined,
        notes: [...kids(r, 'NOTE'), ...kids(r, 'SNOTE')].flatMap(readNote),
        media: readMedia(r),
      })
    } else if (!['HEAD', 'TRLR', 'NOTE', 'SNOTE', 'REPO', 'SOUR', 'OBJE'].includes(r.tag)) skip(r.tag)
  }

  if (!people.size) throw new GedcomError('This file has no people in it.')
  reconcile(people, families, warn)
  inferMarriedNames(people, families)

  for (const p of people.values()) {
    for (const c of [...p.citations, ...p.events.flatMap((e) => e.citations)]) {
      if (c.sourceId && !sources.has(c.sourceId)) warn('Citations that point to a missing source', c.sourceId)
    }
  }

  const software = head && child(head, 'SOUR')
  return {
    people,
    families,
    sources,
    report: {
      version: version || undefined,
      software: (software && child(software, 'NAME')?.value.trim()) || software?.value.trim() || undefined,
      encoding,
      people: people.size,
      families: families.size,
      events: eventCount,
      places: places.size,
      sources: sources.size,
      media: [...files],
      notShown: [...notShown].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count),
      warnings: [...warnings].map(([label, w]) => ({ label, ...w })),
    },
  }
}

const FREE_TEXT = new Set(['NOTE', 'SNOTE', 'TEXT'])

function readRecords(text: string, warn: (label: string, example?: string) => void): Node[] {
  const records: Node[] = []
  const stack: Node[] = []
  let last: Node | undefined
  for (const line of text.replace(/^\ufeff/, '').split(/\r\n|\n|\r/)) {
    if (!line.trim()) continue
    const m = line.match(/^\s*(\d{1,2})\s+(?:@([^@\s][^@]*)@\s+)?([A-Za-z0-9_]+)(?: (.*))?$/)
    const level = m ? Number(m[1]) : -1
    if (!m || level > stack.length) {
      // Some programs break long notes without CONT; keep that text instead of losing it.
      if (last) last.value += `\n${line}`
      // A line break inside free text loses nothing, so only unexpected places are reported.
      if (!last || !FREE_TEXT.has(last.tag))
        warn('Lines that did not follow the format; their text was kept with the line before', line)
      continue
    }
    const tag = m[3].toUpperCase()
    const value = m[4] ?? ''
    stack.length = level
    const parent = stack[level - 1]
    if (parent && (tag === 'CONC' || tag === 'CONT')) {
      parent.value += tag === 'CONT' ? `\n${value}` : value
      last = parent
      // Hold the level so a stray deeper line cannot attach elsewhere.
      stack[level] = parent
      continue
    }
    const node: Node = { tag, id: m[2], value, children: [] }
    if (parent) parent.children.push(node)
    else records.push(node)
    stack[level] = node
    last = node
  }
  return records
}

/** Links are written on both sides in GEDCOM. Accept either side, and drop links to missing records. */
function reconcile(
  people: Map<string, Person>,
  families: Map<string, Family>,
  warn: (l: string, e?: string) => void,
) {
  const missing = 'Links to people or families that are not in the file'
  for (const p of people.values()) {
    p.parentLinks = p.parentLinks.filter((l) => {
      const f = families.get(l.familyId)
      if (!f) {
        warn(missing, l.familyId)
        return false
      }
      if (!f.childIds.includes(p.id)) f.childIds.push(p.id)
      return true
    })
    p.spouseFamilyIds = [...new Set(p.spouseFamilyIds)].filter((id) => {
      const f = families.get(id)
      if (!f) {
        warn(missing, id)
        return false
      }
      if (f.husbandId === p.id || f.wifeId === p.id) return true
      const slot = p.sex === 'F' ? (['wifeId', 'husbandId'] as const) : (['husbandId', 'wifeId'] as const)
      const free = slot.find((s) => !f[s])
      if (free) f[free] = p.id
      return !!free
    })
  }
  for (const f of families.values()) {
    for (const slot of ['husbandId', 'wifeId'] as const) {
      const id = f[slot]
      if (!id) continue
      const p = people.get(id)
      if (!p) {
        warn(missing, id)
        f[slot] = undefined
      } else if (!p.spouseFamilyIds.includes(f.id)) p.spouseFamilyIds.push(f.id)
    }
    f.childIds = f.childIds.filter((id) => {
      const p = people.get(id)
      if (!p) {
        warn(missing, id)
        return false
      }
      if (!p.parentLinks.some((l) => l.familyId === f.id)) p.parentLinks.push({ familyId: f.id })
      return true
    })
  }
}

/**
 * A wife without a recorded married name is shown by her husband's surname. This is only for
 * display and never written to the file. A recorded name always wins, also when it is her own.
 */
function inferMarriedNames(people: Map<string, Person>, families: Map<string, Family>) {
  // Collected first, so that one inferred name can never lead to another.
  const found: [Person, string][] = []
  for (const wife of people.values()) {
    if (wife.sex !== 'F' || wife.name.kind === 'married') continue
    if (!wife.name.given && !wife.name.surname) continue
    const surnames = wife.spouseFamilyIds.flatMap((id) => {
      const f = families.get(id)!
      const husband = people.get((f.husbandId === wife.id ? f.wifeId : f.husbandId) ?? '')
      if (husband?.sex !== 'M' || f.events.some((e) => e.type === 'DIV' || e.type === 'ANUL')) return []
      // "Levi (Cohen)" is a surname with an earlier one in brackets.
      return husband.name.surname.replace(/\s*\([^()]*\)\s*$/, '') || []
    })
    const surname = surnames.at(-1)
    if (surname && surname !== wife.name.surname) found.push([wife, surname])
  }
  for (const [wife, surname] of found) {
    const birth = wife.name
    const full = [birth.given, surname].filter(Boolean).join(' ')
    wife.name = { ...birth, full, surname, kind: 'married', inferred: true }
    if (birth.surname) wife.otherNames.unshift({ ...birth, kind: 'birth' })
  }
}

function readName(n: Node): PersonName {
  const raw = n.value.replace(/\s+/g, ' ').trim()
  const slash = raw.match(/^(.*?)\/(.*?)\/(.*)$/)
  const surname = (slash?.[2] || child(n, 'SURN')?.value || '').trim()
  const given = (slash?.[1] || child(n, 'GIVN')?.value || (slash ? '' : raw)).trim()
  const full =
    raw.replace(/\//g, ' ').replace(/\s+/g, ' ').trim() || [given, surname].filter(Boolean).join(' ')
  return { full: full || 'Unknown', given, surname, nickname: child(n, 'NICK')?.value.trim() || undefined }
}

/** The standard way to write a married name: a second NAME of this type */
export const isMarriedName = (n: { children: { tag: string; value: string }[] }) =>
  n.children.some((c) => c.tag === 'TYPE' && c.value.trim().toLowerCase() === 'married')

/** Married and former surnames, which MyHeritage and others store under the main name */
function readOtherSurnames(n: Node): PersonName[] {
  const { given } = readName(n)
  return n.children
    .filter((c) => (c.tag === '_MARNM' || c.tag === '_FORMERNAME') && c.value.trim())
    .map((c) => {
      const surname = c.value.replace(/\//g, ' ').replace(/\s+/g, ' ').trim()
      const full = !given || surname.startsWith(`${given} `) ? surname : `${given} ${surname}`
      return { full, given, surname, kind: c.tag === '_MARNM' ? 'married' : 'former' }
    })
}

/** GEDCOM 7 writes paths like web addresses, with %20 for a space. Links are kept as they are. */
function readPath(value: string, encoded: boolean): string {
  const path = value.trim().replace(/@@/g, '@')
  if (!encoded || isOnline(path)) return path
  try {
    return decodeURIComponent(path)
  } catch {
    return path
  }
}

const child = (n: Node, tag: string) => n.children.find((c) => c.tag === tag)
const kids = (n: Node, tag: string) => n.children.filter((c) => c.tag === tag)
const pointer = (v: string) => v.trim().match(/^@([^@#][^@]*)@$/)?.[1]

function pick(events: LifeEvent[], types: string[]) {
  const found = types.flatMap((t) => events.filter((e) => e.type === t))
  return found.find((e) => e.date) ?? found[0]
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

/** Several sites export notes as HTML. Reduce it to plain text; it is always rendered as text, never as HTML. */
export function cleanText(s: string): string {
  let t = s.replace(/@@/g, '@')
  // Some exports escape their HTML more than once: &amp;lt;br&amp;gt;
  for (let i = 0; i < 3; i++) {
    const next = t
      .replace(/&(amp|lt|gt|quot|apos|nbsp);/g, (_, e: string) => ENTITIES[e])
      .replace(/&#(\d{1,6});/g, (_, c: string) => String.fromCodePoint(Math.min(Number(c), 0x10ffff)))
    if (next === t) break
    t = next
  }
  if (/<\/?(p|br|b|i|u|em|strong|a|div|span|ul|li)\b[^>]*>/i.test(t)) {
    t = t.replace(/<br\s*\/?>|<\/(p|div|li)>/gi, '\n').replace(/<\/?[a-z][^>]*>/gi, '')
  }
  return t.replace(/\n{3,}/g, '\n\n').trim()
}
