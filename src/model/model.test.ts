import { describe, expect, it } from 'vitest'
import { sampleGedcom } from '../data/sample'
import { lifespan, parseDate, yearLabel } from '../gedcom/dates'
import { decodeGedcom } from '../gedcom/decode'
import { parseGedcom } from '../gedcom/parse'
import { suggestCenter } from './family'
import { buildFan, cellAt, HUB } from './fan'
import { Kinship } from './kinship'
import { PeopleIndex } from './search'
import { suggest } from './suggest'

const ged = (body: string) => `0 HEAD\n1 GEDC\n2 VERS 5.5.1\n${body}\n0 TRLR`

describe('dates', () => {
  it.each([
    ['ABT 1835', 'c. 1835', 'c. 1835'],
    ['3 JUL 1682', '3 Jul 1682', '1682'],
    ['BEF 1700', 'before 1700', 'bef. 1700'],
    ['BET 1675 AND 1680', '1675 – 1680', 'c. 1675'],
    ['11 FEB 1699/00', '11 Feb 1699/00', 'c. 1699'],
    ['@#DJULIAN@ 5 MAR 1600', '5 Mar 1600 (Julian)', '1600'],
    ['@#DHEBREW@ 5 NSN 5700', '5 Nisan 5700 (Hebrew)', 'c. 1939'],
    ["20 בינו' 1938", '20 Jan 1938', '1938'],
    ['22 בספט’ 2016', '22 Sep 2016', '2016'],
    ['7 ביולי 1933', '7 Jul 1933', '1933'],
    ['מרס 1920', 'Mar 1920', '1920'],
    ['בערך 1835', 'c. 1835', 'c. 1835'],
    ['לפני מאי 1900', 'before May 1900', 'bef. 1900'],
    ['בין 2 ביוני 1981 ו-3 ביוני 1981', '2 Jun 1981 – 3 Jun 1981', '1981'],
    ['ט"ו אב תשצ"ז', 'ט"ו אב תשצ"ז', undefined],
    ['20 בחורף 1938', '20 בחורף 1938', undefined],
    ['(around harvest)', 'around harvest', undefined],
    ['31/12/1900', '31/12/1900', undefined],
  ])('%s', (raw, text, year) => {
    const d = parseDate(raw)
    expect(d.text).toBe(text)
    expect(yearLabel(d)).toBe(year)
  })
  it('does not claim someone is dead or alive without evidence', () => {
    expect(lifespan(parseDate('1900'))).toBe('Born 1900')
    expect(lifespan(parseDate('1900'), undefined, true)).toBe('1900 – ?')
  })
})

describe('import', () => {
  it('reads names, notes, sources and one-sided links', () => {
    const t = parseGedcom(
      ged(`0 @I1@ INDI
1 NAME משה /כהן/
2 NICK Moishe
1 NOTE <p>First &amp; line</p>
2 CONT second
2 CONC  half
1 BIRT
2 DATE harvest time
2 PLAC Safed, , Israel
2 SOUR @S1@
3 PAGE 12
3 QUAY 3
1 OBJE
2 FILE a.jpg
0 @I2@ INDI
1 NAME Dad
1 SEX M
0 @F1@ FAM
1 HUSB @I2@
1 CHIL @I1@
1 CHIL @I404@
0 @S1@ SOUR
1 TITL Register`),
    )
    const p = t.people.get('I1')!
    expect(p.name).toMatchObject({ full: 'משה כהן', surname: 'כהן', nickname: 'Moishe' })
    expect(p.notes).toEqual(['First & line\n\nsecond half'])
    expect(p.birth).toMatchObject({
      place: 'Safed, Israel',
      citations: [{ sourceId: 'S1', page: '12', quality: 3 }],
    })
    expect(p.parentLinks).toEqual([{ familyId: 'F1' }])
    expect(t.people.get('I2')!.spouseFamilyIds).toEqual(['F1'])
    expect(p.photo).toMatchObject({ file: 'a.jpg', link: 0 })
    expect(t.report.media).toEqual(['a.jpg'])
    expect(t.report.warnings.map((w) => w.examples[0])).toEqual(['harvest time', 'I404'])
  })
  it('keeps text from broken lines, and reports it only outside free text', () => {
    const t = parseGedcom(
      ged('0 @I1@ INDI\n1 NAME A /B/\n1 NOTE hello\nworld\n2 CONC !\n1 OCCU Baker\nand more'),
    )
    const p = t.people.get('I1')!
    expect(p.notes).toEqual(['hello\nworld!'])
    expect(p.events[0].detail).toBe('Baker\nand more')
    expect(t.report.warnings).toMatchObject([{ count: 1, examples: ['and more'] }])
  })
  it('repairs Hebrew letters cut in half between lines, as MyHeritage writes them', () => {
    const enc = new TextEncoder()
    const [first, second] = enc.encode('ש')
    const file = (cut: number[]) =>
      new Uint8Array([
        ...enc.encode(
          '\ufeff0 HEAD\r\n1 CHAR UTF-8\r\n0 @I1@ INDI\r\n1 NAME דנה /לוי/\r\n2 _MARNM כהן\r\n1 NOTE &amp;lt;b&amp;gt;של',
        ),
        first,
        ...enc.encode('\r\n2 CONC '),
        ...cut,
        ...enc.encode('ום&amp;lt;br&amp;gt;סוף\r\n0 TRLR'),
      ]).buffer
    const good = decodeGedcom(file([second]))
    expect(good.encoding).toBe('UTF-8')
    const t = parseGedcom(good.text)
    const p = t.people.get('I1')!
    expect(p.name.full).toBe('דנה כהן')
    expect(p.otherNames.map((n) => [n.kind, n.full])).toEqual([['birth', 'דנה לוי']])
    expect(p.notes).toEqual(['שלשום\nסוף'])
    expect(t.report.warnings).toEqual([])

    // The other half is really gone: everything else must still be readable, and the report says so.
    const bad = parseGedcom(decodeGedcom(file([])).text)
    expect(bad.people.get('I1')!.name.full).toBe('דנה כהן')
    expect(bad.report.warnings[0].label).toMatch(/damaged/)
  })
  it('rejects other files', () => expect(() => parseGedcom('hello')).toThrow(/GEDCOM/))
  it('decodes ANSEL accents and Windows Hebrew', () => {
    const bytes = (s: string, extra: number[]) =>
      new Uint8Array([...new TextEncoder().encode(s), ...extra]).buffer
    expect(decodeGedcom(bytes('0 HEAD\n1 CHAR ANSEL\n1 NAME ', [0xe2, 0x65])).text).toMatch(/é$/)
    expect(decodeGedcom(bytes('0 HEAD\n1 CHAR WINDOWS-1255\n1 NAME ', [0xe0])).text).toMatch(/א$/)
  })
})

const family = parseGedcom(
  ged(
    [
      ['GF', 'M'],
      ['GM', 'F'],
      ['GM2', 'F'],
      ['DAD', 'M', 'A'],
      ['MOM', 'F'],
      ['UNC', 'M', 'A'],
      ['HUNC', 'M', 'A2'],
      ['ME', 'F', 'B'],
      ['SIS', 'F', 'B'],
      ['COU', 'M', 'C'],
      ['COUW', 'F'],
      ['KID', 'M', 'D'],
      ['X', 'U'],
    ]
      .map(
        ([id, sex, famc]) => `0 @${id}@ INDI\n1 NAME ${id}\n1 SEX ${sex}${famc ? `\n1 FAMC @${famc}@` : ''}`,
      )
      .join('\n') +
      '\n0 @A@ FAM\n1 HUSB @GF@\n1 WIFE @GM@\n0 @A2@ FAM\n1 HUSB @GF@\n1 WIFE @GM2@\n0 @B@ FAM\n1 HUSB @DAD@\n1 WIFE @MOM@\n0 @C@ FAM\n1 HUSB @UNC@\n0 @D@ FAM\n1 HUSB @COU@\n1 WIFE @COUW@',
  ),
)

describe('kinship', () => {
  const k = new Kinship(family, family.people.get('ME')!)
  it.each([
    ['DAD', 'father'],
    ['GM', 'grandmother'],
    ['SIS', 'sister'],
    ['UNC', 'uncle'],
    ['HUNC', 'half-uncle'],
    ['COU', '1st cousin'],
    ['KID', '1st cousin once removed'],
    ['COUW', 'wife of 1st cousin'],
    ['X', undefined],
    ['ME', undefined],
  ])('%s is %s', (id, term) => expect(k.describe(family.people.get(id)!)).toBe(term))
})

describe('fan', () => {
  it('survives a person recorded as their own ancestor', () => {
    const t = parseGedcom(
      ged('0 @A@ INDI\n1 NAME A\n1 FAMC @F@\n1 FAMS @F@\n0 @F@ FAM\n1 HUSB @A@\n1 CHIL @A@'),
    )
    expect(buildFan(t, t.people.get('A')!).rings).toHaveLength(1)
    expect(suggestCenter(t)).toBe('A')
  })
  it('lays out the sample without overlaps, and finds cells by position', () => {
    const t = parseGedcom(sampleGedcom())
    const center = t.people.get(suggestCenter(t))!
    expect(center.name.full).toBe('Clara Marchand')
    const fan = buildFan(t, center)
    expect(fan.rings).toHaveLength(19)
    expect([...fan.byPerson.values()].some((c) => c.length > 1)).toBe(true)
    for (const ring of fan.rings)
      for (let i = 1; i < ring.length; i++) expect(ring[i].a0).toBeGreaterThanOrEqual(ring[i - 1].a1 - 1e-9)
    const father = fan.root.father!
    const a = (father.a0 + father.a1) / 2
    expect(cellAt(fan, Math.cos(a) * (HUB + 10), Math.sin(a) * (HUB + 10), 19)).toBe(father)
    expect(cellAt(fan, 0, 500, 19)).toBeUndefined()
    expect(t.report.warnings).toEqual([])
  })
})

describe('search', () => {
  it('ignores accents, matches other names and years', () => {
    const t = parseGedcom(
      ged(
        '0 @1@ INDI\n1 NAME Étienne /Rivard/\n1 NAME סטפן /ריבר/\n1 BIRT\n2 DATE 1702\n0 @2@ INDI\n1 NAME Etta /Stone/',
      ),
    )
    const s = new PeopleIndex(t)
    const ids = (q: string) => s.find(q).map((p) => p.id)
    expect(ids('etie')).toEqual(['1'])
    expect(ids('riv 1702')).toEqual(['1'])
    expect(ids('ריבר')).toEqual(['1'])
    expect(ids('et')).toHaveLength(2)
  })
})

describe('suggestions', () => {
  const tree = parseGedcom(
    [
      '0 HEAD',
      ...['Tel Aviv, Israel', 'Tel Aviv, Israel', 'Haifa, Israel', 'צפת, ישראל'].flatMap((place, i) => [
        `0 @I${i}@ INDI`,
        '1 NAME Dana /Levi/',
        '1 BIRT',
        `2 PLAC ${place}`,
      ]),
      '0 TRLR',
    ].join('\n'),
  )
  it('match the start of any word, the most used first', () => {
    expect(suggest(tree, 'place', 'isr')).toEqual(['Tel Aviv, Israel', 'Haifa, Israel'])
    expect(suggest(tree, 'place', 'ישר')).toEqual(['צפת, ישראל'])
    expect(suggest(tree, 'surname', 'le')).toEqual(['Levi'])
    expect(suggest(tree, 'place', 'viv')).toEqual([])
  })
  it('stay away when there is nothing to add', () => {
    expect(suggest(tree, 'place', ' ')).toEqual([])
    expect(suggest(tree, 'surname', 'Levi')).toEqual([])
    expect(suggest(tree, 'surname', 'levi')).toEqual(['Levi'])
  })
})
