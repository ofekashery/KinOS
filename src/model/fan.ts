import { parentsOf } from './family'
import type { FamilyTree, Person } from './types'

export const FAN_START = (164 * Math.PI) / 180
export const FAN_SPAN = (212 * Math.PI) / 180
export const HUB = 220
const MAX_CELLS = 120_000

export interface Cell {
  /** "generation:position in the ring" */
  key: string
  person: Person
  gen: number
  /** Angles in canvas radians (clockwise from the right) */
  a0: number
  a1: number
  /** 0.85-3: which grandparent's line; 0/1 father's side, 2/3 mother's side */
  branch: number
  child?: Cell
  father?: Cell
  mother?: Cell
  weight: number
}

export interface Fan {
  root: Cell
  /** rings[g] is sorted by angle */
  rings: Cell[][]
  /** Every position of a person; more than one when lines meet again */
  byPerson: Map<string, Cell[]>
  /** True when the tree was cut to stay responsive */
  truncated: boolean
}

/** Inner rings are wider, so that close family stays readable when the whole tree is in view. */
const RING_WIDTHS = [0, 270, 250, 200, 175, 155, 140]
export const ringWidth = (gen: number) => RING_WIDTHS[gen] ?? 120
export function ringInner(gen: number): number {
  let r = HUB
  for (let g = 1; g < gen; g++) r += ringWidth(g)
  return r
}

export function buildFan(tree: FamilyTree, center: Person): Fan {
  const root: Cell = {
    key: '0:0',
    person: center,
    gen: 0,
    a0: FAN_START,
    a1: FAN_START + FAN_SPAN,
    branch: -1,
    weight: 1,
  }
  const rings: Cell[][] = [[root]]
  const byPerson = new Map([[center.id, [root]]])
  let total = 1
  let truncated = false

  while (true) {
    const ring: Cell[] = []
    for (const c of rings[rings.length - 1]) {
      const { father, mother } = parentsOf(tree, c.person)
      for (const [side, p] of [
        [0, father],
        [1, mother],
      ] as const) {
        if (!p || isAbove(c, p.id)) continue
        const gen = c.gen + 1
        const branch = gen === 1 ? side * 2 : gen === 2 ? c.branch + side : c.branch
        const cell: Cell = {
          key: `${gen}:${ring.length}`,
          person: p,
          gen,
          a0: 0,
          a1: 0,
          branch,
          child: c,
          weight: 1,
        }
        if (side === 0) c.father = cell
        else c.mother = cell
        ring.push(cell)
      }
    }
    if (!ring.length) break
    if (total + ring.length > MAX_CELLS) {
      for (const c of ring) c.child!.father = c.child!.mother = undefined
      truncated = true
      break
    }
    total += ring.length
    for (const c of ring) {
      const list = byPerson.get(c.person.id)
      if (list) list.push(c)
      else byPerson.set(c.person.id, [c])
    }
    rings.push(ring)
  }

  for (let g = rings.length - 1; g > 0; g--) {
    for (const c of rings[g]) c.weight = Math.max(1, (c.father?.weight ?? 0) + (c.mother?.weight ?? 0))
  }

  for (const ring of rings) {
    for (const c of ring) {
      const { father, mother } = c
      const span = c.a1 - c.a0
      // The four grandparents always get equal quarters. Further out, lines with more
      // known ancestors get more room, so that sparse trees stay readable.
      let split = c.a0 + span / 2
      if (c.gen >= 2) {
        const f = father ? father.weight ** 0.85 : 0
        const m = mother ? mother.weight ** 0.85 : 0
        if (f + m > 0) split = c.a0 + (span * f) / (f + m)
      }
      if (father) [father.a0, father.a1] = [c.a0, split]
      if (mother) [mother.a0, mother.a1] = [split, c.a1]
    }
  }
  return { root, rings, byPerson, truncated }
}

/** Guards against files where someone is recorded as their own ancestor. */
function isAbove(c: Cell | undefined, id: string): boolean {
  for (; c; c = c.child) if (c.person.id === id) return true
  return false
}

export function cellAt(fan: Fan, x: number, y: number, generations: number): Cell | undefined {
  const r = Math.hypot(x, y)
  if (r < HUB) return fan.root
  let gen = 1
  let edge = HUB + ringWidth(1)
  while (r >= edge) edge += ringWidth(++gen)
  const ring = gen < generations ? fan.rings[gen] : undefined
  if (!ring) return undefined
  let a = Math.atan2(y, x)
  while (a < FAN_START) a += Math.PI * 2
  const c = ring[firstEndingAfter(ring, a)]
  return c && a >= c.a0 ? c : undefined
}

/** Index of the first cell whose end is past the angle */
export function firstEndingAfter(ring: Cell[], a: number): number {
  let lo = 0,
    hi = ring.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (ring[mid].a1 <= a) lo = mid + 1
    else hi = mid
  }
  return lo
}
