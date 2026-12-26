import { parentFamily, spouseIn } from './family'
import type { Fan } from './fan'
import type { Family, FamilyTree, Person } from './types'

export const CARD_W = 172
export const CARD_H = 58
export const ROW_H = 142
const COUPLE_GAP = 22
const SIBLING_GAP = 18
const BRANCH_GAP = 40
const MAX_CARDS = 3000

export interface TreeCard {
  key: string
  person: Person
  /** Center of the card; the center person is at 0, 0 */
  x: number
  row: number
  /** Same meaning as in the fan chart; -1 for the center, siblings and descendants */
  branch: number
  /** The center or a direct ancestor */
  direct: boolean
  /** Present when this person's spouses and descendants can be opened or closed */
  toggle?: 'open' | 'closed'
  /** People hidden while closed */
  hidden: number
  /** Present on grandparents and beyond, whose siblings can be opened or closed */
  siblings?: { open: boolean; count: number; side: -1 | 1 }
}

export interface Union {
  parents: TreeCard[]
  kids: TreeCard[]
  /** True when other cards stand between the parents, so the line has to pass below them */
  detour: boolean
  /** Where the line leaves the parents, and the height at which it runs along the children */
  stem: number
  bus: number
}

export interface TreeLayout {
  cards: TreeCard[]
  unions: Union[]
  byPerson: Map<string, TreeCard[]>
  byKey: Map<string, TreeCard>
  bounds: { left: number; top: number; right: number; bottom: number }
}

/** A finished part of the drawing and the space it takes in each row */
interface Block {
  cards: TreeCard[]
  unions: Union[]
  edges: Map<number, [number, number]>
}

/** The lines are routed at the end, when everyone has a position. */
const undrawn = { detour: false, stem: 0, bus: 0 }

const emptyBlock = (): Block => ({ cards: [], unions: [], edges: new Map() })

function shift(b: Block, dx: number): Block {
  if (!dx) return b
  for (const c of b.cards) c.x += dx
  for (const e of b.edges.values()) {
    e[0] += dx
    e[1] += dx
  }
  return b
}

function merge(a: Block, b: Block): Block {
  a.cards.push(...b.cards)
  a.unions.push(...b.unions)
  for (const [row, [l, r]] of b.edges) {
    const e = a.edges.get(row)
    if (e) {
      e[0] = Math.min(e[0], l)
      e[1] = Math.max(e[1], r)
    } else a.edges.set(row, [l, r])
  }
  return a
}

/** How far `b` has to move right to clear `a` in every row they share */
function clearance(a: Block, b: Block, gap: number): number {
  let d = -Infinity
  for (const [row, [l]] of b.edges) {
    const e = a.edges.get(row)
    if (e) d = Math.max(d, e[1] + gap - l)
  }
  return d
}

function sideBySide(blocks: Block[], gap: number): Block {
  const out = emptyBlock()
  for (const b of blocks) {
    const d = clearance(out, b, gap)
    merge(out, shift(b, Number.isFinite(d) ? d : 0))
  }
  return out
}

const middle = (cards: TreeCard[]) => {
  const xs = cards.map((c) => c.x)
  return (Math.min(...xs) + Math.max(...xs)) / 2
}

function countHidden(tree: FamilyTree, start: Person): number {
  const seen = new Set([start.id])
  const queue = [start]
  for (const p of queue) {
    for (const id of p.spouseFamilyIds) {
      const f = tree.families.get(id)!
      const spouse = spouseIn(tree, f, p)
      if (spouse) seen.add(spouse.id)
      for (const c of f.childIds) {
        if (seen.has(c)) continue
        seen.add(c)
        queue.push(tree.people.get(c)!)
      }
    }
  }
  return seen.size - 1
}

/** Gives families whose lines would run over each other different heights. */
function routeLines(unions: Union[]) {
  interface Run {
    u: Union
    kids: number[]
    from: number
    to: number
    lane: number
  }
  const rows = new Map<number, Run[]>()
  for (const u of unions) {
    if (!u.kids.length) continue
    const kids = u.kids.map((k) => k.x)
    const mid = middle(u.kids)
    const [a, b] = u.parents.map((p) => p.x).sort((p, q) => p - q)
    // Children hang from the middle of a couple. Between distant parents, drop straight onto them.
    if (a === undefined) u.stem = mid
    else if (b === undefined) u.stem = a
    else u.stem = b - a < CARD_W * 1.5 ? (a + b) / 2 : Math.min(b, Math.max(a, mid))
    const row = u.kids[0].row
    u.bus = row * ROW_H - CARD_H / 2 - 20
    const run = { u, kids, from: Math.min(u.stem, ...kids), to: Math.max(u.stem, ...kids), lane: 0 }
    // A straight line down takes no room sideways.
    if (run.to - run.from < 1) continue
    const same = rows.get(row)
    if (same) same.push(run)
    else rows.set(row, [run])
  }

  const near = 8
  const touches = (a: Run, b: Run) => a.from < b.to + near && b.from < a.to + near
  /** How many lines cross when `a` runs above `b` */
  const crossings = (a: Run, b: Run) => {
    const within = (x: number, r: Run) => x > r.from - near && x < r.to + near
    // On the same spot they would not cross but merge, which is worse.
    const merged = a.kids.filter((x) => Math.abs(x - b.u.stem) < near).length * 10
    return a.kids.filter((x) => within(x, b)).length + Number(within(b.u.stem, a)) + merged
  }
  for (const runs of rows.values()) {
    const placed: Run[] = []
    runs.sort((a, b) => a.from - b.from)
    for (const run of runs) {
      // Try every height among the lines it meets, and take the one with the fewest crossings.
      const met = placed.filter((r) => touches(r, run))
      let best = 0
      let least = Infinity
      for (let i = 0; i <= met.length; i++) {
        let n = 0
        met.forEach((r, j) => (n += j < i ? crossings(run, r) : crossings(r, run)))
        if (n < least) [least, best] = [n, i]
      }
      placed.splice(best < met.length ? placed.indexOf(met[best]) : placed.length, 0, run)
    }
    placed.forEach((run, i) => {
      const below = placed.slice(0, i).filter((r) => touches(r, run))
      run.lane = Math.max(-1, ...below.map((r) => r.lane)) + 1
    })
    const step = Math.min(11, 38 / Math.max(1, ...placed.map((r) => r.lane)))
    for (const r of placed) r.u.bus -= r.lane * step
  }
}

/** Key for opening the siblings of an ancestor; a person's own branch uses their id. */
export const siblingsKey = (personId: string) => `siblings of ${personId}`

interface Options {
  /** Generations of direct ancestors, counting the center */
  generations: number
  /** What the user opened or closed; anyone else follows the default */
  toggled: ReadonlyMap<string, boolean>
}

export function layoutTree(tree: FamilyTree, center: Person, { generations, toggled }: Options): TreeLayout {
  let total = 0
  const times = new Map<string, number>()
  /** The same person keeps the same key when the tree changes, so the view can follow them. */
  const keyFor = (id: string) => {
    const n = (times.get(id) ?? 0) + 1
    times.set(id, n)
    total++
    return n > 1 ? `${id} ${n}` : id
  }
  const makeCard = (person: Person, x: number, row: number, branch: number, direct = false): TreeCard => ({
    key: keyFor(person.id),
    person,
    x,
    row,
    branch,
    direct,
    hidden: 0,
  })
  const place = (b: Block, c: TreeCard) => {
    b.cards.push(c)
    const [l, r] = [c.x - CARD_W / 2, c.x + CARD_W / 2]
    const e = b.edges.get(c.row)
    if (e) {
      e[0] = Math.min(e[0], l)
      e[1] = Math.max(e[1], r)
    } else b.edges.set(c.row, [l, r])
  }

  /** Someone's marriages, with the children's branches laid out side by side */
  const marriagesOf = (person: Person, except?: string) =>
    person.spouseFamilyIds
      .filter((id) => id !== except)
      .map((id) => tree.families.get(id)!)
      .map((f) => ({ f, spouse: spouseIn(tree, f, person) }))
      .filter(({ f, spouse }) => spouse || f.childIds.length)

  /** A person with spouses and descendants below */
  function down(
    person: Person,
    row: number,
    branch: number,
    openLevels: number,
    path: Set<string>,
  ): { block: Block; card: TreeCard } {
    const block = emptyBlock()
    const card = makeCard(person, 0, row, branch, person === center)
    place(block, card)
    const marriages = path.has(person.id) ? [] : marriagesOf(person)
    if (!marriages.length) return { block, card }

    if (person !== center) {
      const open = (toggled.get(person.id) ?? openLevels > 0) && total < MAX_CARDS
      card.toggle = open ? 'open' : 'closed'
      if (!open) {
        card.hidden = countHidden(tree, person)
        return { block, card }
      }
    }

    const inner = new Set(path).add(person.id)
    let spouses = 0
    const kids = marriages.flatMap(({ f, spouse }) => {
      const parents = [card]
      if (spouse) {
        const s = makeCard(spouse, ++spouses * (CARD_W + COUPLE_GAP), row, branch)
        place(block, s)
        parents.push(s)
      }
      const own = f.childIds.map((id) => down(tree.people.get(id)!, row + 1, branch, openLevels - 1, inner))
      block.unions.push({ parents, kids: own.map((k) => k.card), ...undrawn })
      return own
    })
    if (kids.length) {
      const below = sideBySide(
        kids.map((k) => k.block),
        SIBLING_GAP,
      )
      shift(below, middle(block.cards) - middle(kids.map((k) => k.card)))
      merge(block, below)
    }
    return { block, card }
  }

  type Side = -1 | 1

  /** Moves a part outward until it clears everything placed so far, and adds it. */
  const addOutside = (all: Block, part: Block, side: Side, gap: number) => {
    const d = side > 0 ? clearance(all, part, gap) : clearance(part, all, gap)
    if (Number.isFinite(d)) shift(part, side * d)
    merge(all, part)
  }

  /**
   * Everything above a person: the parents, always next to each other, and their relatives.
   * `outer` holds the branches on the outside of the whole drawing. They are placed last, so
   * they make room for closer family and not the other way around.
   */
  interface Above {
    block: Block
    outer: { part: Block; gap: number }[]
  }

  function above(
    person: Person,
    kids: TreeCard[],
    row: number,
    branch: number,
    gen: number,
    path: Set<string>,
    /** The side of the whole drawing this branch is on; undefined when it is between others */
    side: Side | 0 | undefined,
    base?: Block,
  ): Above | undefined {
    const family = parentFamily(tree, person)
    if (!family || gen >= generations || path.has(person.id) || total > MAX_CARDS) return undefined
    const inner = new Set(path).add(person.id)
    const block = base ?? emptyBlock()
    const at = middle(kids)

    const members = ([-1, 1] as const).flatMap((s) => {
      const id = s < 0 ? family.husbandId : family.wifeId
      const p = id ? tree.people.get(id) : undefined
      if (!p) return []
      const step = s < 0 ? 0 : 1
      const b = gen === 1 ? step * 2 : gen === 2 ? branch + step : branch
      return [{ p, side: s, branch: b, card: makeCard(p, at, row, b, true) }]
    })
    if (members.length === 2) for (const m of members) m.card.x += (m.side * (CARD_W + COUPLE_GAP)) / 2
    for (const m of members) place(block, m.card)
    block.unions.push({ parents: members.map((m) => m.card), kids, ...undrawn })

    const outer: Above['outer'] = []
    const ups: { side: Side; up: Above }[] = []
    for (const m of members) {
      // Side 0 is the center's own couple: both of its sides are on the outside.
      const isOuter = side === 0 || side === m.side
      const add = (part: Block, gap: number) => {
        if (isOuter && side !== 0) outer.push({ part, gap })
        else addOutside(block, part, m.side, gap)
      }
      const openLevels = gen <= 1 ? 3 : 0

      if (!inner.has(m.p.id)) {
        const own = new Set(inner).add(m.p.id)
        for (const { f, spouse } of marriagesOf(m.p, family.id)) {
          const part = emptyBlock()
          const parents = [m.card]
          if (spouse) {
            const s = makeCard(spouse, 0, row, m.branch)
            place(part, s)
            parents.push(s)
          }
          const half = f.childIds.map((id) =>
            down(tree.people.get(id)!, row + 1, m.branch, openLevels - 1, own),
          )
          if (half.length) {
            const below = sideBySide(
              half.map((k) => k.block),
              SIBLING_GAP,
            )
            merge(part, shift(below, -middle(half.map((k) => k.card))))
          }
          part.unions.push({ parents, kids: half.map((k) => k.card), ...undrawn })
          add(part, COUPLE_GAP)
        }
      }

      const line = [m.card]
      const upFamily = gen + 1 < generations ? parentFamily(tree, m.p) : undefined
      const ids = upFamily?.childIds.filter((id) => id !== m.p.id) ?? []
      // Aunts and uncles are always there. Further up, siblings start closed.
      const open = gen <= 1 || (toggled.get(siblingsKey(m.p.id)) ?? false)
      if (gen > 1 && ids.length) m.card.siblings = { open, count: ids.length, side: m.side }
      if (open) {
        for (const id of m.side < 0 ? ids.reverse() : ids) {
          const s = down(tree.people.get(id)!, row, m.branch, openLevels, inner)
          line.push(s.card)
          add(s.block, SIBLING_GAP)
        }
      }
      // Siblings placed later have no position yet, so only count those that do.
      const placed = isOuter && side !== 0 ? [m.card] : line
      const up = above(m.p, placed, row - 1, m.branch, gen + 1, inner, isOuter ? m.side : undefined)
      if (up) {
        up.block.unions.find((u) => u.kids === placed)!.kids = line
        ups.push({ side: m.side, up })
      }
    }

    // Clear what is below, then share the space between the father's and the mother's side.
    for (const { side: s, up } of ups) {
      const d = s > 0 ? clearance(block, up.block, BRANCH_GAP) : clearance(up.block, block, BRANCH_GAP)
      if (d > 0) shift(up.block, s * d)
    }
    if (ups.length === 2) {
      const d = clearance(ups[0].up.block, ups[1].up.block, BRANCH_GAP)
      if (d > 0) for (const { side: s, up } of ups) shift(up.block, (s * d) / 2)
    }
    for (const { up } of ups) merge(block, up.block)
    for (const { side: s, up } of ups) {
      if (side === 0) for (const o of up.outer) addOutside(block, o.part, s, o.gap)
      else outer.push(...up.outer)
    }
    return { block, outer }
  }

  const start = new Set<string>()
  const own = down(center, 0, -1, 3, start)
  const order = generations > 1 ? (parentFamily(tree, center)?.childIds ?? [center.id]) : [center.id]
  const generation = order.map((id) =>
    id === center.id ? own : down(tree.people.get(id)!, 0, -1, 3, new Set([center.id])),
  )
  const block = sideBySide(
    generation.map((g) => g.block),
    SIBLING_GAP,
  )
  above(
    center,
    generation.map((g) => g.card),
    -1,
    -1,
    1,
    start,
    0,
    block,
  )
  shift(block, -own.card.x)

  const byPerson = new Map<string, TreeCard[]>()
  const rows = new Map<number, number[]>()
  for (const c of block.cards) {
    const same = byPerson.get(c.person.id)
    if (same) same.push(c)
    else byPerson.set(c.person.id, [c])
    const xs = rows.get(c.row)
    if (xs) xs.push(c.x)
    else rows.set(c.row, [c.x])
  }
  // The first position is the one search leads to: prefer the direct line.
  for (const same of byPerson.values()) same.sort((a, b) => Number(b.direct) - Number(a.direct))
  for (const u of block.unions) {
    if (u.parents.length < 2) continue
    const [a, b] = u.parents.map((p) => p.x).sort((x, y) => x - y)
    u.detour = rows.get(u.parents[0].row)!.some((x) => x > a && x < b)
  }
  routeLines(block.unions)

  const edges = [...block.edges]
  return {
    cards: block.cards,
    unions: block.unions,
    byPerson,
    byKey: new Map(block.cards.map((c) => [c.key, c])),
    bounds: {
      left: Math.min(...edges.map(([, e]) => e[0])),
      right: Math.max(...edges.map(([, e]) => e[1])),
      top: Math.min(...edges.map(([row]) => row)) * ROW_H - CARD_H / 2,
      bottom: Math.max(...edges.map(([row]) => row)) * ROW_H + CARD_H / 2 + 14,
    },
  }
}

/**
 * What has to be open for a person to appear: the closed branches on the way, and enough
 * generations. Undefined when they are not related to anyone in the view.
 */
export function pathTo(
  tree: FamilyTree,
  fan: Fan,
  person: Person,
): { open: string[]; generations: number } | undefined {
  const queue: { p: Person; open: string[]; viaChild?: boolean }[] = [{ p: person, open: [] }]
  // Spouses appear beside the relative they married, once that relative is open.
  for (const id of person.spouseFamilyIds) {
    const spouse = spouseIn(tree, tree.families.get(id)!, person)
    if (spouse) queue.push({ p: spouse, open: [spouse.id] })
  }
  const seen = new Set<string>()
  for (const { p, open, viaChild } of queue) {
    const cell = fan.byPerson.get(p.id)?.[0]
    // Ancestors themselves are always open.
    if (cell) {
      const needed = open.filter((id) => id !== p.id)
      if (viaChild && cell.child) needed.push(siblingsKey(cell.child.person.id))
      return { open: needed, generations: cell.gen + 1 }
    }
    if (seen.has(p.id)) continue
    seen.add(p.id)
    const f: Family | undefined = parentFamily(tree, p)
    for (const id of [f?.husbandId, f?.wifeId]) {
      const parent = id ? tree.people.get(id) : undefined
      if (parent) queue.push({ p: parent, open: [...open, parent.id], viaChild: true })
    }
  }
  return undefined
}
