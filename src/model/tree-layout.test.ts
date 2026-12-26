import { describe, expect, it } from 'vitest'
import { sampleGedcom } from '../data/sample'
import { parseGedcom } from '../gedcom/parse'
import { suggestCenter } from './family'
import { buildFan } from './fan'
import { CARD_W, layoutTree, pathTo, siblingsKey, type TreeLayout } from './tree-layout'

const none = new Map<string, boolean>()

function expectNoOverlap(l: TreeLayout) {
  const rows = Map.groupBy(l.cards, (c) => c.row)
  for (const cards of rows.values()) {
    const xs = cards.map((c) => c.x).sort((a, b) => a - b)
    for (let i = 1; i < xs.length; i++) expect(xs[i] - xs[i - 1]).toBeGreaterThanOrEqual(CARD_W)
  }
}

/** Whatever is open: couples in the direct line touch, and the parents are centered over their children. */
function expectCouplesTogether(l: TreeLayout) {
  for (const { parents } of l.unions) {
    if (parents.length < 2 || !parents.every((p) => p.direct)) continue
    expect(Math.abs(parents[0].x - parents[1].x)).toBeLessThan(CARD_W * 1.2)
  }
  const own = l.unions.find((u) => u.parents[0]?.row === -1 && u.kids.some((k) => k.x === 0 && k.direct))!
  const mid = (cards: { x: number }[]) => {
    const xs = cards.map((c) => c.x)
    return (Math.min(...xs) + Math.max(...xs)) / 2
  }
  expect(mid(own.parents)).toBeCloseTo(mid(own.kids))
}

/** Lines of different families never run along the same height at the same place. */
function expectSeparateLines(l: TreeLayout) {
  const runs = l.unions.flatMap((u) => {
    if (!u.kids.length) return []
    const xs = [u.stem, ...u.kids.map((k) => k.x)]
    const [from, to] = [Math.min(...xs), Math.max(...xs)]
    return to - from < 1 ? [] : [{ from, to, bus: u.bus }]
  })
  for (const r of runs) {
    const same = runs.filter((o) => o !== r && Math.abs(o.bus - r.bus) < 1 && o.from < r.to && r.from < o.to)
    expect(same).toEqual([])
  }
}

/** id sex childOf? */
const people = `ME F A|SIS F A|DAD M B|MOM F C|STEP F|HALF M D|AUNT F B|UNCLE M|COUSIN M E|GF M G|GM F H|GUNCLE M G|GWIFE F|GCOUSIN M I|GGF M|GMSIB M H|HF M L|HFSIB F L|HFSIS F L|HFF M|GMKID F J|MGF M|KIDMAN M|KID F K|LONER U`
const families = `A DAD MOM|B GF GM|C MGF|D DAD STEP|E UNCLE AUNT|G GGF|H HF|I GUNCLE GWIFE|J GMSIB|K KIDMAN ME|L HFF`
const tree = parseGedcom(
  [
    '0 HEAD',
    ...people.split('|').map((l) => {
      const [id, sex, famc] = l.split(' ')
      return `0 @${id}@ INDI\n1 NAME ${id}\n1 SEX ${sex}${famc ? `\n1 FAMC @${famc}@` : ''}`
    }),
    ...families.split('|').map((l) => {
      const [id, ...parents] = l.split(' ')
      const sex = (p: string) => (new RegExp(`(^|\\|)${p} F`).test(people) ? 'WIFE' : 'HUSB')
      return `0 @${id}@ FAM\n${parents.map((p) => `1 ${sex(p)} @${p}@`).join('\n')}`
    }),
  ].join('\n'),
)
const me = tree.people.get('ME')!
const fan = buildFan(tree, me)
const lay = (toggled = none, generations = 9) => layoutTree(tree, me, { generations, toggled })
const x = (l: TreeLayout, id: string) => l.byPerson.get(id)![0].x

describe('family tree layout', () => {
  it('shows close relatives, and closes far branches', () => {
    const l = lay()
    expectNoOverlap(l)
    expectCouplesTogether(l)
    for (const id of ['SIS', 'HALF', 'STEP', 'AUNT', 'UNCLE', 'COUSIN', 'KID', 'KIDMAN', 'GGF']) {
      expect(l.byPerson.has(id), id).toBe(true)
    }
    expect(l.byPerson.has('GUNCLE')).toBe(false)
    expect(l.byPerson.get('GF')![0].siblings).toEqual({ open: false, count: 1, side: -1 })
    const opened = lay(new Map([[siblingsKey('GF'), true]]))
    expect(opened.byPerson.get('GUNCLE')![0]).toMatchObject({ toggle: 'closed', hidden: 2, row: -2 })
    expect(x(l, 'ME')).toBe(0)
    expect(x(l, 'AUNT')).toBeLessThan(x(l, 'DAD'))
    expect(x(l, 'DAD')).toBeLessThan(x(l, 'MOM'))
    expect(l.unions.some((u) => u.detour)).toBe(false)
  })
  it('opens and closes branches', () => {
    const l = lay(
      new Map([
        [siblingsKey('GF'), true],
        [siblingsKey('GM'), true],
        ['GMSIB', true],
        ['GUNCLE', true],
        ['AUNT', false],
      ]),
    )
    expectNoOverlap(l)
    expectCouplesTogether(l)
    expect(l.byPerson.has('GCOUSIN')).toBe(true)
    expect(l.byPerson.has('COUSIN')).toBe(false)
    expect(l.byPerson.has('GMKID')).toBe(true)
  })
  it('keeps siblings of an ancestor beside them, not beyond another family', () => {
    const l = lay(new Map([[siblingsKey('HF'), true]]))
    expectNoOverlap(l)
    expectCouplesTogether(l)
    expectSeparateLines(l)
    // The father's father is to the left of this whole family.
    for (const id of ['HFSIB', 'HFSIS']) {
      expect(x(l, id)).toBeGreaterThan(x(l, 'GGF'))
      expect(x(l, id)).toBeLessThan(x(l, 'HF'))
    }
  })
  it('keeps the key of a person when others appear', () => {
    const before = lay()
    const after = lay(new Map([[siblingsKey('GF'), true]]))
    expect(after.cards.length).toBeGreaterThan(before.cards.length)
    expect(after.byKey.size).toBe(after.cards.length)
    for (const c of before.cards) expect(after.byKey.get(c.key)?.person.id).toBe(c.person.id)
  })
  it('limits generations', () => expect([...lay(none, 2).byPerson.keys()]).not.toContain('GF'))
  it('knows what to open to reach someone', () => {
    expect(pathTo(tree, fan, tree.people.get('GCOUSIN')!)?.open).toContain('GUNCLE')
    expect(pathTo(tree, fan, tree.people.get('GWIFE')!)?.open).toEqual(['GUNCLE', siblingsKey('GF')])
    expect(pathTo(tree, fan, tree.people.get('LONER')!)).toBeUndefined()
  })
  it('reaches every related person in a large tree without overlaps', () => {
    const big = parseGedcom(sampleGedcom())
    const center = big.people.get(suggestCenter(big))!
    const bigFan = buildFan(big, center)
    const everyone = [...big.people.values()]
    for (let i = 0; i < everyone.length; i += 211) {
      const p = everyone[i]
      const path = pathTo(big, bigFan, p)!
      if (path.generations > 8) continue
      const l = layoutTree(big, center, {
        generations: Math.max(5, path.generations),
        toggled: new Map(path.open.map((id) => [id, true])),
      })
      expect(l.byPerson.has(p.id), p.name.full).toBe(true)
      expectNoOverlap(l)
      expectCouplesTogether(l)
      expectSeparateLines(l)
    }
    expectNoOverlap(layoutTree(big, everyone[3000], { generations: 6, toggled: none }))
  })
})
