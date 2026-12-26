import { parentsOf, spouseIn } from './family'
import type { FamilyTree, Person, Sex } from './types'

const by = (sex: Sex, m: string, f: string, u: string) => (sex === 'M' ? m : sex === 'F' ? f : u)

export function ordinal(n: number): string {
  const t = n % 100
  if (t >= 11 && t <= 13) return `${n}th`
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`
}

/** "great-", "2nd great-", "10th great-" */
const greats = (n: number) => (n <= 0 ? '' : n === 1 ? 'great-' : `${ordinal(n)} great-`)

export function ancestorTerm(gen: number, sex: Sex): string {
  if (gen === 1) return by(sex, 'father', 'mother', 'parent')
  return greats(gen - 2) + by(sex, 'grandfather', 'grandmother', 'grandparent')
}

/** `up`: steps from the center to the shared ancestor. `down`: steps from there to the person. */
function bloodTerm(up: number, down: number, sex: Sex, half: boolean): string {
  if (down === 0) return ancestorTerm(up, sex)
  if (up === 0) {
    if (down === 1) return by(sex, 'son', 'daughter', 'child')
    return greats(down - 2) + by(sex, 'grandson', 'granddaughter', 'grandchild')
  }
  const h = half ? 'half-' : ''
  if (up === 1 && down === 1) return h + by(sex, 'brother', 'sister', 'sibling')
  if (down === 1) return h + greats(up - 2) + by(sex, 'uncle', 'aunt', "parent's sibling")
  if (up === 1) return h + greats(down - 2) + by(sex, 'nephew', 'niece', "sibling's child")
  const degree = Math.min(up, down) - 1
  const removed = Math.abs(up - down)
  const times =
    removed === 0
      ? ''
      : removed === 1
        ? ' once removed'
        : removed === 2
          ? ' twice removed'
          : ` ${removed} times removed`
  return `${half ? 'half ' : ''}${ordinal(degree)} cousin${times}`
}

function ancestorDistances(tree: FamilyTree, start: Person): Map<string, number> {
  const dist = new Map([[start.id, 0]])
  const queue = [start]
  for (let i = 0; i < queue.length; i++) {
    const { father, mother } = parentsOf(tree, queue[i])
    for (const p of [father, mother]) {
      if (p && !dist.has(p.id)) {
        dist.set(p.id, dist.get(queue[i].id)! + 1)
        queue.push(p)
      }
    }
  }
  return dist
}

/** Describes people relative to one center person; reuses the center's ancestor map between calls. */
export class Kinship {
  private readonly up: Map<string, number>
  constructor(
    private readonly tree: FamilyTree,
    private readonly center: Person,
  ) {
    this.up = ancestorDistances(tree, center)
  }

  private blood(p: Person): string | undefined {
    const down = ancestorDistances(this.tree, p)
    let best: { up: number; down: number } | undefined
    const shared: string[] = []
    for (const [id, d] of down) {
      const u = this.up.get(id)
      if (u === undefined) continue
      const total = u + d
      if (!best || total < best.up + best.down) {
        best = { up: u, down: d }
        shared.length = 0
        shared.push(id)
      } else if (total === best.up + best.down && u === best.up) shared.push(id)
    }
    if (!best) return undefined
    // Half relation only when both sides have another known parent and it differs.
    let half = false
    if (best.up > 0 && best.down > 0 && shared.length === 1) {
      half =
        this.knownOtherParent(this.center, best.up, shared[0]) &&
        this.knownOtherParent(p, best.down, shared[0])
    }
    return bloodTerm(best.up, best.down, p.sex, half)
  }

  private knownOtherParent(start: Person, steps: number, ancestorId: string): boolean {
    let level = [start]
    for (let i = 1; i < steps; i++) {
      level = level.flatMap((p) => Object.values(parentsOf(this.tree, p)).filter((x) => x !== undefined))
    }
    return level.some((p) => {
      const { father, mother } = parentsOf(this.tree, p)
      return !!father && !!mother && (father.id === ancestorId || mother.id === ancestorId)
    })
  }

  /** "10th great-grandfather", "wife of 2nd cousin", or undefined when no link is found */
  describe(p: Person): string | undefined {
    if (p.id === this.center.id) return undefined
    const blood = this.blood(p)
    if (blood) return blood
    for (const id of p.spouseFamilyIds) {
      const spouse = spouseIn(this.tree, this.tree.families.get(id)!, p)
      if (!spouse) continue
      const role = by(p.sex, 'husband', 'wife', 'partner')
      if (spouse.id === this.center.id) return role
      const term = this.blood(spouse)
      if (term) return `${role} of ${term}`
    }
    return undefined
  }
}
