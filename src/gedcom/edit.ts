import type { Family, FamilyTree, Sex } from '../model/types'
import { dateForInput, readDateInput } from './dates'
import { isOnline, mimeOf } from '../media/kind'
import { cleanText, FAMILY_EVENTS, isMarriedName, PERSON_EVENTS } from './parse'

/**
 * Edits the text of a GEDCOM file in place. The text stays the only source of truth: a change
 * rewrites the lines it is about, and every other line is kept exactly as it was, including
 * fields this app does not know.
 */

interface Line {
  level: number
  id?: string
  tag: string
  value: string
  /** The line as written, with its line ending and any broken lines that followed it */
  raw: string
  children: Line[]
}

export interface EventDraft {
  /** Position among the record's events; absent for a new one */
  index?: number
  type: string
  /** What a custom event is called */
  name: string
  date: string
  place: string
  detail: string
}

export interface PersonDraft {
  given: string
  surname: string
  marriedName: string
  sex: Sex
  birth: { date: string; place: string }
  deceased: boolean
  death: { date: string; place: string }
  events: EventDraft[]
  notes: { index?: number; text: string }[]
}

export const blankPerson = (): PersonDraft => ({
  given: '',
  surname: '',
  marriedName: '',
  sex: 'U',
  birth: { date: '', place: '' },
  deceased: false,
  death: { date: '', place: '' },
  events: [],
  notes: [],
})

/** What a source backs up: one event of a person or couple, or the whole record */
export interface FactRef {
  record: 'INDI' | 'FAM'
  id: string
  /** Position among the record's events */
  event?: number
}

/** What a photo or document belongs to. With `citation`, one source of that fact. */
export interface MediaOwner {
  record: 'INDI' | 'FAM' | 'SOUR'
  id: string
  event?: number
  citation?: number
}

export interface CitationDraft {
  page: string
  text: string
  /** GEDCOM QUAY; empty when the file does not say */
  quality: '' | '0' | '1' | '2' | '3'
}

export interface SourceDraft {
  title: string
  author: string
  publication: string
}

/** Facts carry their content on the line itself; events only have a date and a place. */
const HAS_DETAIL = new Set('OCCU EDUC RELI NATI TITL CAST DSCR PROP NCHI NMR FACT EVEN'.split(' '))
export const isCustom = (type: string) => type === 'EVEN' || type === 'FACT'
export const hasDetail = (e: EventDraft) => HAS_DETAIL.has(e.type) || !!e.detail

const isText = (l: Line) => l.tag === 'CONC' || l.tag === 'CONT'
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()
const pointsTo = (l: Line, id: string) => l.value.trim() === `@${id}@`

export class GedcomEditor {
  private readonly records: Line[] = []
  private readonly before: string = ''
  private readonly eol: string
  private readonly closed: boolean
  private readonly v7: boolean
  /** Lines that came from the file, as opposed to added ones */
  private readonly original = new Set<Line>()

  constructor(text: string) {
    this.eol = text.match(/\r\n|\n|\r/)?.[0] ?? '\n'
    this.closed = /[\r\n]$/.test(text)
    const stack: Line[] = []
    let last: Line | undefined
    for (const raw of (this.closed ? text : text + this.eol).match(/[^\r\n]*(?:\r\n|\n|\r)/g) ?? []) {
      // Must agree with the reader about what is a line and what is a broken piece of one.
      const m = raw
        .replace(/^\ufeff/, '')
        .replace(/[\r\n]+$/, '')
        .match(/^\s*(\d{1,2})\s+(?:@([^@\s][^@]*)@\s+)?([A-Za-z0-9_]+)(?: (.*))?$/)
      const level = m ? Number(m[1]) : -1
      if (!m || level > stack.length) {
        if (last) last.raw += raw
        else this.before += raw
        continue
      }
      const line: Line = { level, id: m[2], tag: m[3].toUpperCase(), value: m[4] ?? '', raw, children: [] }
      stack.length = level
      if (level) stack[level - 1].children.push(line)
      else this.records.push(line)
      this.original.add(line)
      stack[level] = line
      last = line
    }
    const gedc = this.records.find((r) => r.tag === 'HEAD')?.children.find((c) => c.tag === 'GEDC')
    this.v7 = !!gedc?.children
      .find((c) => c.tag === 'VERS')
      ?.value.trim()
      .startsWith('7')
  }

  toString(): string {
    const out = [this.before]
    const write = (l: Line) => {
      out.push(l.raw)
      l.children.forEach(write)
    }
    this.records.forEach(write)
    const text = out.join('')
    return this.closed ? text : text.slice(0, -this.eol.length)
  }

  /** The app always writes UTF-8, so the file must not claim to be anything else. */
  declareUtf8(): this {
    const char = this.records.find((r) => r.tag === 'HEAD')?.children.find((c) => c.tag === 'CHAR')
    if (char && char.value.trim().toUpperCase() !== 'UTF-8') {
      this.write(char, 'UTF-8')
      char.children = []
    }
    return this
  }

  // --- people

  personDraft(id: string): PersonDraft {
    const r = this.record(id, 'INDI')
    const name = child(r, 'NAME')
    const slash = name?.value.match(/^(.*?)\/(.*?)\//)
    const sex = child(r, 'SEX')?.value.trim()[0]?.toUpperCase()
    const events = this.eventsOf(r)
    const birth = mainBirth(r)
    const death = child(r, 'DEAT')
    return {
      given: oneLine(slash ? slash[1] : name?.value || '') || valueOf(name, 'GIVN'),
      surname: oneLine(slash?.[2] ?? '') || valueOf(name, 'SURN'),
      marriedName: readMarriedName(r),
      sex: sex === 'M' || sex === 'F' ? sex : 'U',
      birth: { date: dateOf(birth), place: valueOf(birth, 'PLAC') },
      deceased: !!death,
      death: { date: dateOf(death), place: valueOf(death, 'PLAC') },
      events: events.flatMap((e, index) => (e === birth || e === death ? [] : this.eventDraft(e, index))),
      notes: r.children
        .filter((c) => c.tag === 'NOTE' || c.tag === 'SNOTE')
        .map((n, index) => ({ index, text: this.noteText(n) })),
    }
  }

  addPerson(draft: PersonDraft): string {
    const id = this.newRecord('INDI', 'I')
    this.updatePerson(id, draft)
    return id
  }

  updatePerson(id: string, now: PersonDraft) {
    const r = this.record(id, 'INDI')
    const was = this.personDraft(id)
    const events = this.eventsOf(r)
    const notes = r.children.filter((c) => c.tag === 'NOTE' || c.tag === 'SNOTE')
    const birth = mainBirth(r)
    const death = child(r, 'DEAT')

    let name = child(r, 'NAME')
    if (!name) {
      name = this.line(1, 'NAME', '')
      r.children.unshift(name)
    }
    const given = oneLine(now.given).replace(/\//g, '')
    const surname = oneLine(now.surname).replace(/\//g, '')
    if (given !== was.given || surname !== was.surname || !name.value) {
      const suffix = name.value.match(/^.*?\/.*?\/(.*)$/)?.[1] ?? ''
      this.write(name, `${given} /${surname}/${suffix}`.trim())
      // These repeat the parts of the name, so they may not disagree with it.
      if (child(name, 'GIVN')) this.setChild(name, 'GIVN', given)
      if (child(name, 'SURN')) this.setChild(name, 'SURN', surname)
    }
    this.updateMarriedName(r, name, was, { given, marriedName: oneLine(now.marriedName).replace(/\//g, '') })
    if (now.sex !== was.sex) {
      const sex = child(r, 'SEX')
      if (sex) this.write(sex, now.sex)
      else r.children.splice(r.children.indexOf(name) + 1, 0, this.line(1, 'SEX', now.sex))
    }

    this.updateMain(
      r,
      'BIRT',
      birth,
      was.birth,
      now.birth,
      !!(now.birth.date.trim() || now.birth.place.trim()),
    )
    this.updateMain(r, 'DEAT', death, was.death, now.death, now.deceased)
    this.updateEvents(r, events, was.events, now.events)

    for (const { index, text } of was.notes) {
      const next = now.notes.find((n) => n.index === index)
      const node = notes[index!]
      if (!next?.text.trim()) {
        // An empty note that was already there is not a deletion by the user.
        if (text.trim() || !next) remove(r, node)
      } else if (next.text !== text) {
        // A note record can be shared, so an edited copy is written on this person only.
        if (node.value.trim().match(/^@[^@#][^@]*@$/)) node.tag = 'NOTE'
        this.writeText(node, next.text)
      }
    }
    for (const n of now.notes) {
      if (n.index !== undefined || !n.text.trim()) continue
      const node = this.line(1, 'NOTE', '')
      this.writeText(node, n.text)
      r.children.push(node)
    }
  }

  private updateMarriedName(
    r: Line,
    main: Line,
    was: PersonDraft,
    now: { given: string; marriedName: string },
  ) {
    const own = marriedLine(r)
    const changed = now.marriedName !== was.marriedName
    if (own) {
      if (changed && !now.marriedName) return remove(r, own)
      const m = own.value.match(/^(.*?)\/.*?\/(.*)$/)
      // This line repeats the first name, so it follows a correction of it.
      const follows = now.given !== was.given && oneLine(m?.[1] ?? '') === was.given
      if (!changed && !follows) return
      const given = follows || !m ? now.given : oneLine(m[1])
      this.write(own, `${given} /${now.marriedName}/${m?.[2] ?? ''}`.trim())
      if (child(own, 'GIVN')) this.setChild(own, 'GIVN', given)
      if (child(own, 'SURN')) this.setChild(own, 'SURN', now.marriedName)
    } else if (changed && this.v7 && !child(main, '_MARNM')) {
      const line = this.line(1, 'NAME', `${now.given} /${now.marriedName}/`.trim())
      line.children.push(this.line(2, 'TYPE', 'MARRIED'))
      r.children.splice(r.children.indexOf(main) + 1, 0, line)
      // Older files use this field, which MyHeritage and most other programs read.
    } else if (changed) this.setChild(main, '_MARNM', now.marriedName)
  }

  /** Also removes every link to the person, and families that are left without any content. */
  deletePerson(id: string) {
    const r = this.record(id, 'INDI')
    const families = this.records.filter(
      (f) =>
        f.tag === 'FAM' &&
        (f.children.some((c) => pointsTo(c, id)) || r.children.some((c) => pointsTo(c, f.id ?? ''))),
    )
    this.records.splice(this.records.indexOf(r), 1)
    this.removePointers(id)
    for (const f of families) this.prune(f)
  }

  // --- families

  familyDraft(id: string): EventDraft[] {
    return this.eventsOf(this.record(id, 'FAM')).map((e, i) => this.eventDraft(e, i)[0] ?? emptyEvent(e, i))
  }

  updateFamily(id: string, now: EventDraft[]) {
    const r = this.record(id, 'FAM')
    this.updateEvents(r, this.eventsOf(r), this.familyDraft(id), now)
  }

  addFamily = () => this.newRecord('FAM', 'F')

  /** Some files write a link only on one side. Complete it before changing the family. */
  completeLinks(f: Family) {
    const r = this.record(f.id, 'FAM')
    const link = (id: string, tag: string, back: string, tags: string[]) => {
      if (!r.children.some((c) => tags.includes(c.tag) && pointsTo(c, id)))
        r.children.push(this.line(1, tag, `@${id}@`))
      this.linkBack(id, back, f.id)
    }
    if (f.husbandId) link(f.husbandId, 'HUSB', 'FAMS', ['HUSB', 'WIFE'])
    if (f.wifeId) link(f.wifeId, 'WIFE', 'FAMS', ['HUSB', 'WIFE'])
    for (const id of f.childIds) link(id, 'CHIL', 'FAMC', ['CHIL'])
  }

  addPartner(familyId: string, personId: string, sex: Sex) {
    const r = this.record(familyId, 'FAM')
    const partners = r.children.filter((c) => c.tag === 'HUSB' || c.tag === 'WIFE')
    if (partners.length > 1) throw new Error('This family already has two partners.')
    const [wanted, other] = sex === 'F' ? ['WIFE', 'HUSB'] : ['HUSB', 'WIFE']
    const tag = partners.some((p) => p.tag === wanted) ? other : wanted
    r.children.splice(
      partners.length ? r.children.indexOf(partners[0]) + 1 : 0,
      0,
      this.line(1, tag, `@${personId}@`),
    )
    this.linkBack(personId, 'FAMS', familyId)
  }

  addChild(familyId: string, childId: string, beforeId?: string) {
    const r = this.record(familyId, 'FAM')
    const next = beforeId ? r.children.findIndex((c) => c.tag === 'CHIL' && pointsTo(c, beforeId)) : -1
    const last = r.children.findLastIndex((c) => ['CHIL', 'HUSB', 'WIFE'].includes(c.tag))
    r.children.splice(next < 0 ? last + 1 : next, 0, this.line(1, 'CHIL', `@${childId}@`))
    this.linkBack(childId, 'FAMC', familyId)
  }

  /** Takes a person out of a family. The person and the rest of the family stay. */
  leaveFamily(familyId: string, personId: string, role: 'child' | 'partner') {
    const f = this.record(familyId, 'FAM')
    const p = this.record(personId, 'INDI')
    const tags = role === 'child' ? ['CHIL'] : ['HUSB', 'WIFE']
    const back = role === 'child' ? 'FAMC' : 'FAMS'
    f.children = f.children.filter((c) => !(tags.includes(c.tag) && pointsTo(c, personId)))
    p.children = p.children.filter((c) => !(c.tag === back && pointsTo(c, familyId)))
    this.prune(f)
  }

  // --- sources

  /** `index` counts the citations of this fact, in the order the reader lists them. */
  citationDraft(at: FactRef, index: number): CitationDraft {
    const c = this.citation(at, index)
    const quality = valueOf(c, 'QUAY')
    return {
      page: valueOf(c, 'PAGE'),
      text: this.quotes(c)
        .map((t) => this.noteText(t))
        .join('\n'),
      quality: /^[0-3]$/.test(quality) ? (quality as CitationDraft['quality']) : '',
    }
  }

  addCitation(at: FactRef, sourceId: string, draft: CitationDraft) {
    const parent = this.fact(at)
    const c = this.line(parent.level + 1, 'SOUR', `@${sourceId}@`)
    const last = parent.children.findLastIndex((x) => x.tag === 'SOUR')
    parent.children.splice(last < 0 ? parent.children.length : last + 1, 0, c)
    this.updateCitation(at, this.citations(parent).indexOf(c), draft)
  }

  updateCitation(at: FactRef, index: number, now: CitationDraft) {
    const c = this.citation(at, index)
    const was = this.citationDraft(at, index)
    if (now.page.trim() !== was.page) this.setChild(c, 'PAGE', now.page)
    if (now.quality !== was.quality) this.setChild(c, 'QUAY', now.quality)
    if (now.text.trim() === was.text.trim()) return
    const [first, ...others] = this.quotes(c)
    const data = child(c, 'DATA')
    for (const t of now.text.trim() ? others : [first, ...others]) {
      remove(c, t)
      if (data) remove(data, t)
    }
    if (now.text.trim()) {
      let quote = first
      if (!quote) {
        const parent = data ?? this.line(c.level + 1, 'DATA', '')
        if (!data) c.children.push(parent)
        quote = this.line(parent.level + 1, 'TEXT', '')
        parent.children.push(quote)
      }
      this.writeText(quote, now.text.trim())
    } else if (data && !data.children.length) remove(c, data)
  }

  /** The source itself stays in the file, for other facts that use it or will use it. */
  removeCitation(at: FactRef, index: number) {
    remove(this.fact(at), this.citation(at, index))
  }

  addSource(draft: SourceDraft): string {
    const id = this.newRecord('SOUR', 'S')
    this.updateSource(id, draft)
    return id
  }

  sourceDraft(id: string): SourceDraft {
    const r = this.record(id, 'SOUR')
    const read = (tag: string) => {
      const l = child(r, tag)
      return l ? oneLine(this.noteText(l)) : ''
    }
    return { title: read('TITL') || read('ABBR'), author: read('AUTH'), publication: read('PUBL') }
  }

  updateSource(id: string, now: SourceDraft) {
    const r = this.record(id, 'SOUR')
    const was = this.sourceDraft(id)
    const fields = [
      ['TITL', 'title'],
      ['AUTH', 'author'],
      ['PUBL', 'publication'],
    ] as const
    for (const [tag, field] of fields) {
      const value = oneLine(now[field])
      if (value === was[field]) continue
      const line = value ? (child(r, tag) ?? this.setChild(r, tag, value)!) : this.setChild(r, tag, '')
      if (line) this.writeText(line, value)
    }
  }

  // --- photos and documents

  /** The file is kept in a record of its own, which every GEDCOM version allows. Returns its position. */
  addMedia(at: MediaOwner, file: string, title: string): number {
    const parent = this.mediaOwner(at)
    const id = this.newRecord('OBJE', 'M')
    const encode = this.v7 && !isOnline(file)
    const line = this.line(1, 'FILE', encode ? file.split('/').map(encodeURIComponent).join('/') : file)
    const format = this.v7 ? mimeOf(file) : file.match(/\.(\w+)$/)?.[1].toLowerCase()
    line.children.push(this.line(2, 'FORM', format ?? 'application/octet-stream'))
    if (oneLine(title)) {
      const titl = this.line(2, 'TITL', '')
      this.writeText(titl, oneLine(title))
      line.children.push(titl)
    }
    this.record(id, 'OBJE').children.push(line)
    const last = parent.children.findLastIndex((c) => c.tag === 'OBJE')
    const link = this.line(parent.level + 1, 'OBJE', `@${id}@`)
    parent.children.splice(last < 0 ? parent.children.length : last + 1, 0, link)
    return parent.children.filter((c) => c.tag === 'OBJE').indexOf(link)
  }

  /** The file on disk is never deleted, only what the tree says about it. */
  removeMedia(at: MediaOwner, link: number) {
    const parent = this.mediaOwner(at)
    const line = this.mediaLink(parent, link)
    remove(parent, line)
    const record = this.records.find((r) => r.tag === 'OBJE' && r.id && pointsTo(line, r.id))
    const uses = (l: Line): boolean => pointsTo(l, record!.id!) || l.children.some(uses)
    if (record && !this.records.some(uses)) this.records.splice(this.records.indexOf(record), 1)
  }

  setProfilePhoto(personId: string, link: number) {
    const r = this.record(personId, 'INDI')
    const chosen = this.mediaLink(r, link)
    for (const l of r.children) {
      if (l.tag === 'OBJE' && l !== chosen)
        l.children = l.children.filter((c) => c.tag !== '_PRIM' && c.tag !== '_PERSONALPHOTO')
    }
    this.setChild(chosen, '_PRIM', 'Y')
    // Programs that do not know the mark take the first photo.
    const first = r.children.findIndex((c) => c.tag === 'OBJE')
    remove(r, chosen)
    r.children.splice(first, 0, chosen)
  }

  private mediaOwner({ record, id, event, citation }: MediaOwner): Line {
    if (record === 'SOUR') return this.record(id, 'SOUR')
    const at = { record, id, event }
    return citation === undefined ? this.fact(at) : this.citation(at, citation)
  }

  private mediaLink(parent: Line, link: number): Line {
    const line = parent.children.filter((c) => c.tag === 'OBJE')[link]
    if (!line) throw new Error('This file is no longer in the tree.')
    return line
  }

  private fact(at: FactRef): Line {
    const r = this.record(at.id, at.record)
    const fact = at.event === undefined ? r : this.eventsOf(r)[at.event]
    if (!fact) throw new Error('This event is no longer in the file.')
    return fact
  }

  private citations = (fact: Line) => fact.children.filter((c) => c.tag === 'SOUR')

  private citation(at: FactRef, index: number): Line {
    const c = this.citations(this.fact(at))[index]
    if (!c) throw new Error('This source is no longer in the file.')
    return c
  }

  private quotes = (c: Line) =>
    [c, child(c, 'DATA')].flatMap((l) => l?.children.filter((t) => t.tag === 'TEXT') ?? [])

  // --- lines

  private record(id: string, tag: string): Line {
    const r = this.records.find((x) => x.id === id && x.tag === tag)
    if (!r) throw new Error(`There is no ${tag} ${id} in this file.`)
    return r
  }

  private newRecord(tag: string, prefix: string): string {
    const pattern = new RegExp(`^${prefix}(\\d+)$`)
    let n = 0
    for (const r of this.records) n = Math.max(n, Number(r.id?.match(pattern)?.[1] ?? 0))
    const id = `${prefix}${n + 1}`
    const line = this.line(0, tag, '', id)
    const last = this.records.findLastIndex((r) => r.tag === tag)
    const end = this.records.findIndex((r) => r.tag === 'TRLR')
    this.records.splice(last >= 0 ? last + 1 : end >= 0 ? end : this.records.length, 0, line)
    return id
  }

  private line(level: number, tag: string, value: string, id?: string): Line {
    const l: Line = { level, id, tag, value, raw: '', children: [] }
    this.write(l, value)
    return l
  }

  private write(l: Line, value: string) {
    l.value = value
    l.raw = `${l.level} ${l.id ? `@${l.id}@ ` : ''}${l.tag}${value ? ` ${value}` : ''}${this.eol}`
  }

  private setChild(parent: Line, tag: string, input: string) {
    const value = oneLine(input)
    const c = child(parent, tag)
    if (c && value) this.write(c, value)
    else if (c) remove(parent, c)
    else if (value) parent.children.push(this.line(parent.level + 1, tag, value))
    return child(parent, tag)
  }

  /** Writes text of any length, which GEDCOM spreads over several lines. */
  private writeText(l: Line, text: string) {
    const escaped = this.v7 ? text.replace(/^@/gm, '@@') : text.replace(/@/g, '@@')
    const parts: [string, string][] = []
    for (const row of escaped.replace(/\s+$/, '').split(/\r\n|\n|\r/)) {
      const letters = [...row]
      let tag = 'CONT'
      do {
        // Readers may trim spaces at the ends of a line, so never break beside one.
        let n = this.v7 ? letters.length : Math.min(200, letters.length)
        while (n > 1 && n < letters.length && /[\s@]/.test(letters[n - 1] + letters[n])) n--
        parts.push([tag, letters.splice(0, n).join('')])
        tag = 'CONC'
      } while (letters.length)
    }
    this.write(l, parts[0][1])
    l.children = [
      ...parts.slice(1).map(([tag, value]) => this.line(l.level + 1, tag, value)),
      ...l.children.filter((c) => !isText(c)),
    ]
  }

  private noteText(n: Line): string {
    const ref = n.value.trim().match(/^@([^@#][^@]*)@$/)?.[1]
    const from = ref ? this.records.find((r) => r.id === ref) : n
    if (!from) return ''
    const own = (l: Line) => {
      const broken = l.raw.split(/\r\n|\n|\r/).slice(1, -1)
      return [l.value, ...broken.filter((b) => b.trim())].join('\n')
    }
    return cleanText(
      from.children
        .filter(isText)
        .reduce((text, c) => text + (c.tag === 'CONT' ? '\n' : '') + own(c), own(from)),
    )
  }

  private linkBack(personId: string, tag: string, familyId: string) {
    const p = this.record(personId, 'INDI')
    if (!p.children.some((c) => c.tag === tag && pointsTo(c, familyId)))
      p.children.push(this.line(1, tag, `@${familyId}@`))
  }

  private removePointers(id: string) {
    const clean = (l: Line) => {
      l.children = l.children.filter((c) => !pointsTo(c, id))
      l.children.forEach(clean)
    }
    this.records.forEach(clean)
  }

  private prune(f: Line) {
    const links = f.children.filter((c) => ['HUSB', 'WIFE', 'CHIL'].includes(c.tag))
    const bookkeeping = ['RIN', '_UID', 'UID', 'CHAN', 'CREA', '_UPD', 'NCHI']
    const saysNothing = (c: Line) =>
      links.includes(c) ||
      bookkeeping.includes(c.tag) ||
      (!!FAMILY_EVENTS[c.tag] && !c.children.length && ['', 'Y'].includes(c.value.trim()))
    if (links.length > 1 || !f.children.every(saysNothing)) return
    this.records.splice(this.records.indexOf(f), 1)
    if (f.id) this.removePointers(f.id)
  }

  // --- events

  private eventsOf(r: Line): Line[] {
    const known = r.tag === 'FAM' ? FAMILY_EVENTS : PERSON_EVENTS
    return r.children.filter((c) => known[c.tag])
  }

  private eventDraft(e: Line, index: number): EventDraft[] {
    const text = oneLine(this.noteText(e))
    const value = text === 'Y' ? '' : text
    const draft = {
      index,
      type: e.tag,
      name: isCustom(e.tag) ? valueOf(e, 'TYPE') : '',
      date: dateOf(e),
      place: valueOf(e, 'PLAC'),
      detail: value,
    }
    // Some sites write contact details as an empty residence.
    return e.tag === 'RESI' && !draft.date && !draft.place && !draft.detail ? [] : [draft]
  }

  private updateMain(
    r: Line,
    tag: string,
    node: Line | undefined,
    was: { date: string; place: string },
    now: { date: string; place: string },
    wanted: boolean,
  ) {
    if (!wanted) {
      if (!node) return
      // Clearing the birth fields keeps sources and notes about it; "not deceased" is a clear removal.
      if (tag === 'BIRT') {
        this.writeEvent(node, { ...was, detail: '', name: '' }, { ...now, detail: '', name: '' })
        if (!node.children.length && (was.date || was.place)) remove(r, node)
      } else remove(r, node)
      return
    }
    const target = node ?? this.insertEvent(r, tag)
    this.writeEvent(target, { ...was, detail: '', name: '' }, { ...now, detail: '', name: '' })
  }

  private updateEvents(r: Line, nodes: Line[], was: EventDraft[], now: EventDraft[]) {
    for (const w of was) {
      const n = now.find((e) => e.index === w.index)
      if (n) this.writeEvent(nodes[w.index!], w, n)
      else remove(r, nodes[w.index!])
    }
    for (const n of now) {
      if (n.index !== undefined) continue
      this.writeEvent(this.insertEvent(r, n.type), { name: '', date: '', place: '', detail: '' }, n)
    }
  }

  private insertEvent(r: Line, tag: string): Line {
    const line = this.line(1, tag, '')
    const events = this.eventsOf(r)
    const heads = r.children.filter((c) => ['NAME', 'SEX', 'HUSB', 'WIFE', 'CHIL'].includes(c.tag))
    const after = tag === 'BIRT' ? heads.at(-1) : (events.at(-1) ?? heads.at(-1))
    r.children.splice(after ? r.children.indexOf(after) + 1 : 0, 0, line)
    return line
  }

  private writeEvent(
    e: Line,
    was: Pick<EventDraft, 'name' | 'date' | 'place' | 'detail'>,
    now: Pick<EventDraft, 'name' | 'date' | 'place' | 'detail'>,
  ) {
    const isNew = !e.value && !e.children.length && !this.original.has(e)
    const same = (['name', 'date', 'place', 'detail'] as const).every((k) => now[k].trim() === was[k])
    // Files also contain bare events without the "Y". Leave those as they are until they are edited.
    if (same && !isNew) return
    if (now.date.trim() !== was.date) {
      const date = this.setChild(e, 'DATE', now.date.trim() && readDateInput(now.date).gedcom)
      // A time or phrase belongs to the old date.
      if (date) date.children = []
    }
    if (now.place.trim() !== was.place) {
      const place = this.setChild(e, 'PLAC', now.place)
      // So do coordinates and translations of the old place.
      if (place) place.children = place.children.filter((c) => c.tag === 'NOTE' || c.tag === 'SOUR')
    }
    if (now.name.trim() !== was.name) this.setChild(e, 'TYPE', now.name)
    if (now.detail.trim() !== was.detail) {
      this.write(e, oneLine(now.detail))
      e.children = e.children.filter((c) => !isText(c))
    }
    // Without any details, "Y" is what says that the event did happen.
    const bare = !e.value.trim() && !child(e, 'DATE') && !child(e, 'PLAC')
    if (bare && !HAS_DETAIL.has(e.tag) && e.tag !== 'BIRT' && e.tag !== 'RESI') this.write(e, 'Y')
  }
}

const child = (l: Line, tag: string) => l.children.find((c) => c.tag === tag)
const valueOf = (l: Line | undefined, tag: string) => oneLine((l && child(l, tag)?.value) ?? '')
const dateOf = (l: Line | undefined) => dateForInput(valueOf(l, 'DATE'))
const remove = (parent: Line, l: Line) => {
  parent.children = parent.children.filter((c) => c !== l)
}
/** A separate NAME line for the married name; the first NAME is always the main one */
const marriedLine = (r: Line) =>
  r.children
    .filter((c) => c.tag === 'NAME')
    .slice(1)
    .find(isMarriedName)
const readMarriedName = (r: Line) => {
  const own = marriedLine(r)
  const surname = own
    ? (own.value.match(/\/(.*?)\//)?.[1] ?? valueOf(own, 'SURN'))
    : valueOf(child(r, 'NAME'), '_MARNM').replace(/\//g, ' ')
  return oneLine(surname)
}
const emptyEvent = (e: Line, index: number): EventDraft => ({
  index,
  type: e.tag,
  name: '',
  date: '',
  place: '',
  detail: '',
})
/** The same choice the reader makes when a file has several births */
function mainBirth(r: Line): Line | undefined {
  const births = r.children.filter((c) => c.tag === 'BIRT')
  return births.find((b) => child(b, 'DATE')?.value.trim()) ?? births[0]
}

// --- relatives

export type Relation = 'father' | 'mother' | 'partner' | 'child' | 'sibling'

/** Why an existing person cannot take this role, or undefined when they can */
export function cannotRelate(
  tree: FamilyTree,
  relation: Relation,
  personId: string,
  otherId: string,
): string | undefined {
  const person = tree.people.get(personId)!
  const other = tree.people.get(otherId)!
  const [me, them] = [person.name.full, other.name.full]
  if (personId === otherId) return 'Choose someone else. A person cannot be their own relative.'
  const partners = person.spouseFamilyIds.map((id) => tree.families.get(id)!)
  if (relation === 'partner') {
    return partners.some((f) => f.husbandId === otherId || f.wifeId === otherId)
      ? `${them} is already a partner of ${me}.`
      : undefined
  }
  if (relation === 'father' || relation === 'mother') {
    const known = person.parentLinks.map((l) => tree.families.get(l.familyId)!)
    if (known.some((f) => f.husbandId === otherId || f.wifeId === otherId))
      return `${them} is already a parent of ${me}.`
    return isAncestor(tree, personId, otherId) ? `${them} is a descendant of ${me}.` : undefined
  }
  if (isAncestor(tree, otherId, personId)) return `${them} is an ancestor of ${me}.`
  return other.parentLinks.length
    ? `${them} already has parents in this tree. Remove that link first, in the Family tab of ${them}.`
    : undefined
}

function isAncestor(tree: FamilyTree, ancestorId: string, ofId: string): boolean {
  const seen = new Set([ofId])
  for (const id of seen) {
    for (const link of tree.people.get(id)!.parentLinks) {
      const f = tree.families.get(link.familyId)!
      for (const parent of [f.husbandId, f.wifeId]) {
        if (parent === ancestorId) return true
        if (parent) seen.add(parent)
      }
    }
  }
  return false
}

/**
 * Connects two people. `familyId` says which family a child or partner joins; without it a new
 * family starts. Parents and siblings always use the family the person grew up in.
 */
export function relate(
  editor: GedcomEditor,
  tree: FamilyTree,
  relation: Relation,
  personId: string,
  other: { id: string; sex: Sex; born?: number },
  parentsId: string | undefined,
  familyId?: string,
) {
  const person = tree.people.get(personId)!
  const existing = relation === 'partner' || relation === 'child' ? familyId : parentsId
  const family = existing ? tree.families.get(existing) : undefined
  if (family) editor.completeLinks(family)
  const id = family?.id ?? editor.addFamily()

  if (relation === 'father' || relation === 'mother') {
    const known = family?.husbandId ?? family?.wifeId
    // When the two parents already are a couple, the child joins them instead of making a second couple.
    const couple =
      known &&
      family!.childIds.length === 1 &&
      [...tree.families.values()].find(
        (f) =>
          f !== family &&
          [f.husbandId, f.wifeId].includes(known) &&
          [f.husbandId, f.wifeId].includes(other.id),
      )
    if (couple) {
      editor.completeLinks(couple)
      editor.leaveFamily(id, personId, 'child')
      editor.addChild(couple.id, personId, nextSibling(tree, couple, person.birth?.date?.from))
      return
    }
    if (!family) editor.addChild(id, personId)
    editor.addPartner(id, other.id, relation === 'mother' ? 'F' : 'M')
  } else if (relation === 'partner') {
    if (!family) editor.addPartner(id, personId, person.sex)
    editor.addPartner(id, other.id, other.sex)
  } else {
    if (!family) {
      if (relation === 'child') editor.addPartner(id, personId, person.sex)
      else editor.addChild(id, personId)
    }
    editor.addChild(id, other.id, family && nextSibling(tree, family, other.born))
  }
}

/** Children are listed by age, so a new one goes before the first younger sibling. */
function nextSibling(tree: FamilyTree, f: Family, born: number | undefined): string | undefined {
  if (born === undefined) return undefined
  return f.childIds.find((id) => (tree.people.get(id)!.birth?.date?.from ?? -Infinity) > born)
}
