import { describe, expect, it } from 'vitest'
import { sampleGedcom } from '../data/sample'
import { birthSurnameOf, parentFamily } from '../model/family'
import { dateForInput, parseDate, readDateInput } from './dates'
import { blankPerson, cannotRelate, GedcomEditor, relate, type Relation } from './edit'
import { parseGedcom } from './parse'

const file = [
  '\ufeff0 HEAD',
  '1 GEDC',
  '2 VERS 5.5.1',
  '1 CHAR ANSEL',
  '0 @I1@ INDI',
  '1 _UPD 12 JUN 2026',
  '1 NAME Dana /Levi/ Jr.',
  '2 GIVN Dana',
  '2 SURN Levi',
  '2 _MARNM Cohen',
  '1 SEX F',
  '1 BIRT',
  '2 DATE ABT 1900',
  '3 TIME 10:00',
  '2 PLAC Safed',
  '3 MAP',
  '4 LATI N32.9',
  '2 SOUR @S1@',
  '3 PAGE 12',
  '1 RESI',
  '2 EMAIL a@@b.c',
  '1 OCCU Baker',
  '1 BURI',
  '1 OBJE',
  '2 FILE https://example.com/a.jpg',
  '1 NOTE first line',
  'a broken line',
  '2 CONT second',
  '2 CONC  half',
  '1 FAMC @F1@',
  '0 @I2@ INDI',
  '1 NAME Dad /Levi/',
  '1 SEX M',
  '0 @I3@ INDI',
  '1 NAME Young /Levi/',
  '1 BIRT',
  '2 DATE 1910',
  '1 FAMC @F1@',
  '0 @I4@ INDI',
  '1 NAME Mom //',
  '1 SEX F',
  '1 ASSO @I1@',
  '0 @F1@ FAM',
  '1 HUSB @I2@',
  '1 CHIL @I1@',
  '1 CHIL @I3@',
  '1 MARR',
  '0 @S1@ SOUR',
  '1 TITL Register',
  '0 TRLR',
].join('\r\n')

const lines = (s: string) => s.split('\r\n')
/** Lines that disappeared and lines that are new */
const diff = (a: string, b: string) => ({
  gone: lines(a).filter((l) => !lines(b).includes(l)),
  added: lines(b).filter((l) => !lines(a).includes(l)),
})
const change = (text: string, work: (e: GedcomEditor) => void) => {
  const e = new GedcomEditor(text)
  work(e)
  return e.toString()
}
const connect = (text: string, r: Relation, id: string, other: string, familyId?: string) => {
  const tree = parseGedcom(text)
  const o = tree.people.get(other)!
  return change(text, (e) =>
    relate(
      e,
      tree,
      r,
      id,
      { id: other, sex: o.sex, born: o.birth?.date?.from },
      parentFamily(tree, tree.people.get(id)!)?.id,
      familyId,
    ),
  )
}

describe('typed dates', () => {
  it.each([
    ['5 january 2004', '5 JAN 2004'],
    ['Jan 5, 2004', '5 JAN 2004'],
    ['2004-01-05', '5 JAN 2004'],
    ['25/1/2004', '25 JAN 2004'],
    ['about 1835', 'ABT 1835'],
    ['c. 1835', 'ABT 1835'],
    ['between 1675 and Sept 1680', 'BET 1675 AND SEP 1680'],
    ['1675-1680', 'BET 1675 AND 1680'],
    ['20 בינואר 1938', '20 JAN 1938'],
    ['4/5/1938', '(4/5/1938)'],
    ['31 Feb 1938', '(31 Feb 1938)'],
    ['after the war', '(after the war)'],
  ])('%s', (typed, gedcom) => expect(readDateInput(typed).gedcom).toBe(gedcom))
  it('offers existing dates in a form that reads back the same', () => {
    for (const raw of [
      'BET 1675 AND 1680',
      'ABT 1835',
      '3 JUL 1682',
      'FROM 1900 TO 1910',
      '11 FEB 1699/00',
      '@#DJULIAN@ 5 MAR 1600',
      '(around harvest)',
    ]) {
      expect(parseDate(readDateInput(dateForInput(raw)).gedcom)).toMatchObject({ text: parseDate(raw).text })
    }
    expect(dateForInput('BET 1675 AND 1680')).toBe('between 1675 and 1680')
  })
})

describe('editing', () => {
  it('changes nothing when nothing was changed', () => {
    for (const text of [file, `${file}\r\n`, sampleGedcom()]) {
      expect(change(text, () => {}) === text).toBe(true)
      const tree = parseGedcom(text)
      const ids = [...tree.people.keys()].slice(0, 200)
      const families = [...tree.families.keys()].slice(0, 200)
      const same = change(text, (e) => {
        for (const id of ids) e.updatePerson(id, e.personDraft(id))
        for (const id of families) e.updateFamily(id, e.familyDraft(id))
      })
      expect(same === text).toBe(true)
    }
  })
  it('rewrites only the lines that were edited', () => {
    const next = change(file, (e) => {
      const d = e.personDraft('I1')
      expect(d).toMatchObject({
        given: 'Dana',
        surname: 'Levi',
        marriedName: 'Cohen',
        birth: { date: 'about 1900' },
      })
      expect(d.events.map((x) => x.type)).toEqual(['OCCU', 'BURI'])
      e.updatePerson('I1', {
        ...d,
        given: 'Dina',
        birth: { date: '3 May 1901', place: 'Safed' },
        deceased: true,
      })
    })
    expect(diff(file, next)).toEqual({
      gone: ['1 NAME Dana /Levi/ Jr.', '2 GIVN Dana', '2 DATE ABT 1900', '3 TIME 10:00'],
      added: ['1 NAME Dina /Levi/ Jr.', '2 GIVN Dina', '2 DATE 3 MAY 1901', '1 DEAT Y'],
    })
    const p = parseGedcom(next).people.get('I1')!
    expect(p.isDeceased).toBe(true)
    expect(p.birth!.citations).toHaveLength(1)
  })
  it('reads and writes married names the way the file does', () => {
    const shown = (text: string) => parseGedcom(text).people.get('I1')!.name.full
    const set = (text: string, part: object) =>
      change(text, (e) => e.updatePerson('I1', { ...e.personDraft('I1'), ...part }))

    expect(shown(file)).toBe('Dana Cohen')
    const custom = set(file, { marriedName: 'Katz' })
    expect(diff(file, custom)).toEqual({ gone: ['2 _MARNM Cohen'], added: ['2 _MARNM Katz'] })
    expect(shown(set(file, { marriedName: '' }))).toBe('Dana Levi Jr.')

    // The standard form: a second NAME. New files (GEDCOM 7) get it, existing lines are updated.
    const v7 = file.replace('2 VERS 5.5.1', '2 VERS 7.0').replace('2 _MARNM Cohen\r\n', '')
    expect(shown(v7)).toBe('Dana Levi Jr.')
    const standard = set(v7, { marriedName: 'Katz' })
    expect(diff(v7, standard)).toEqual({ gone: [], added: ['1 NAME Dana /Katz/', '2 TYPE MARRIED'] })
    expect(shown(standard)).toBe('Dana Katz')
    const renamed = set(standard, { given: 'Dina' })
    expect(shown(renamed)).toBe('Dina Katz')
    expect(birthSurnameOf(parseGedcom(renamed).people.get('I1')!)).toBe('Levi')
    expect(set(renamed, { marriedName: '', given: 'Dana' })).toBe(v7)
  })
  it("shows a wife by her husband's surname until a married name is recorded", () => {
    // I4 is "Mom" without a surname, I2 becomes "Dad Cohen (Katz)".
    const couple = connect(file.replace('Dad /Levi/', 'Dad /Cohen (Katz)/'), 'partner', 'I2', 'I4')
    const mom = (text: string) => parseGedcom(text).people.get('I4')!
    const family = [...parseGedcom(couple).families.values()].find((f) => f.wifeId === 'I4')!.id
    const set = (part: object) =>
      change(couple, (e) => e.updatePerson('I4', { ...e.personDraft('I4'), ...part }))

    expect(mom(couple).name).toMatchObject({ full: 'Mom Cohen', inferred: true })
    expect(mom(couple).otherNames).toEqual([])
    // Only shown: opening and closing the form writes nothing.
    expect(set({})).toBe(couple)
    expect(birthSurnameOf(mom(set({ surname: 'Peretz' })))).toBe('Peretz')
    // Keeping her own name is recorded as a married name that is the same.
    expect(mom(set({ surname: 'Peretz', marriedName: 'Peretz' })).name.full).toBe('Mom Peretz')
    const divorced = change(couple, (e) =>
      e.updateFamily(family, [{ type: 'DIV', name: '', date: '', place: '', detail: '' }]),
    )
    expect(mom(divorced).name.full).toBe('Mom')
  })
  it('adds, edits and removes sources of single facts', () => {
    const birth = { record: 'INDI', id: 'I1', event: 0 } as const
    const dana = (text: string) => parseGedcom(text).people.get('I1')!
    const e = new GedcomEditor(file)
    expect(e.citationDraft(birth, 0)).toEqual({ page: '12', text: '', quality: '' })
    expect(change(file, (x) => x.updateCitation(birth, 0, x.citationDraft(birth, 0)))).toBe(file)
    expect(change(file, (x) => x.updateSource('S1', x.sourceDraft('S1')))).toBe(file)

    const quoted = change(file, (x) =>
      x.updateCitation(birth, 0, { page: '14', text: 'Dana,\nborn in Safed', quality: '3' }),
    )
    expect(diff(file, quoted)).toEqual({
      gone: ['3 PAGE 12'],
      added: ['3 PAGE 14', '3 QUAY 3', '3 DATA', '4 TEXT Dana,', '5 CONT born in Safed'],
    })
    const cited = dana(quoted).events[0].citations[0]
    expect(cited).toMatchObject({ sourceId: 'S1', page: '14', text: 'Dana,\nborn in Safed', quality: 3 })
    const cleared = change(quoted, (x) => x.updateCitation(birth, 0, { page: '12', text: '', quality: '' }))
    expect(cleared).toBe(file)

    // The event numbers of the editor and the reader have to mean the same event.
    const baker = dana(file).events.findIndex((x) => x.type === 'OCCU')
    const added = change(file, (x) => {
      const id = x.addSource({ title: 'City guide', author: 'A. Printer', publication: '' })
      x.addCitation({ record: 'INDI', id: 'I1', event: baker }, id, { page: '3', text: '', quality: '' })
    })
    expect(diff(file, added)).toEqual({
      gone: [],
      added: ['2 SOUR @S2@', '3 PAGE 3', '0 @S2@ SOUR', '1 TITL City guide', '1 AUTH A. Printer'],
    })
    expect(dana(added).events[baker].citations[0].sourceId).toBe('S2')

    const family = { record: 'FAM', id: 'F1', event: 0 } as const
    const wedding = change(file, (x) => x.addCitation(family, 'S1', { page: '', text: '', quality: '' }))
    expect(parseGedcom(wedding).families.get('F1')!.events[0].citations).toHaveLength(1)
    expect(change(wedding, (x) => x.removeCitation(family, 0))).toBe(file)
    expect(() => e.removeCitation(birth, 5)).toThrow()
  })
  it('drops coordinates of the old place, and handles events', () => {
    const next = change(file, (e) => {
      const d = e.personDraft('I1')
      e.updatePerson('I1', {
        ...d,
        birth: { ...d.birth, place: 'Haifa' },
        events: [
          { ...d.events[0], detail: 'Teacher' },
          { type: 'EVEN', name: 'Moved house', date: '1930', place: '', detail: '' },
        ],
      })
    })
    expect(next).not.toContain('LATI')
    expect(next).toContain('2 EMAIL a@@b.c')
    const p = parseGedcom(next).people.get('I1')!
    expect(p.events.map((x) => [x.label, x.detail])).toContainEqual(['Occupation', 'Teacher'])
    expect(p.events.map((x) => x.label)).toContain('Moved house')
  })
  it('writes long notes so that they read back the same', () => {
    const text = `${'מילה ארוכה '.repeat(60)}end\n\nmail me@home.org\n${'x'.repeat(450)}`
    const next = change(file, (e) => {
      const d = e.personDraft('I1')
      expect(d.notes[0].text).toBe('first line\na broken line\nsecond half')
      e.updatePerson('I1', { ...d, notes: [{ index: 0, text }, { text: 'Another' }] })
    })
    expect(parseGedcom(next).people.get('I1')!.notes).toEqual([text, 'Another'])
    expect(Math.max(...lines(next).map((l) => l.length))).toBeLessThan(256)
  })
  it('adds relatives on both sides of the link, in order of birth', () => {
    let id = ''
    let next = change(file, (e) => {
      id = e.addPerson({ ...blankPerson(), given: 'Middle', sex: 'M', birth: { date: '1905', place: '' } })
    })
    next = connect(next, 'child', 'I2', id, 'F1')
    expect(id).toBe('I5')
    expect(parseGedcom(next).families.get('F1')!.childIds).toEqual(['I1', id, 'I3'])
    expect(next).toContain('1 FAMC @F1@\r\n0 @F1@ FAM')
    next = connect(next, 'mother', 'I1', 'I4')
    expect(parseGedcom(next).families.get('F1')).toMatchObject({ husbandId: 'I2', wifeId: 'I4' })
    expect(parseGedcom(next).report.warnings).toEqual([])
    expect(cannotRelate(parseGedcom(next), 'child', 'I1', 'I2')).toMatch(/ancestor/)
    expect(cannotRelate(parseGedcom(next), 'father', 'I2', 'I1')).toMatch(/descendant/)
    expect(cannotRelate(parseGedcom(next), 'child', 'I4', 'I3')).toMatch(/already has parents/)
  })
  it('joins an existing couple instead of creating it twice', () => {
    // I2 and I4 are a couple; a new child knows only its father so far.
    let next = connect(file, 'partner', 'I2', 'I4')
    const couple = [...parseGedcom(next).families.values()].find((f) => f.wifeId === 'I4')!.id
    next = change(next, (e) => e.addPerson({ ...blankPerson(), given: 'Kid' }))
    next = connect(next, 'father', 'I5', 'I2')
    next = connect(next, 'mother', 'I5', 'I4')
    const t = parseGedcom(next)
    expect(t.families.get(couple)!.childIds).toEqual(['I5'])
    expect(t.families.size).toBe(2)
  })
  it('unlinks and deletes without leaving loose ends', () => {
    let next = change(file, (e) => e.leaveFamily('F1', 'I3', 'child'))
    expect(parseGedcom(next).families.get('F1')!.childIds).toEqual(['I1'])
    next = change(next, (e) => e.deletePerson('I1'))
    expect(next).not.toMatch(/@I1@|@F1@/)
    expect(next).toContain('0 @S1@ SOUR')
    expect(parseGedcom(next).report.warnings).toEqual([])
  })
  it('declares the encoding it is saved in', () =>
    expect(new GedcomEditor(file).declareUtf8().toString()).toContain('1 CHAR UTF-8\r\n'))
})
