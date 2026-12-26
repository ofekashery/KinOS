import type { Family, FamilyTree, Person } from './types'

/** The family used for the ancestor chart: birth parents first, otherwise the first one listed. */
export function parentFamily(tree: FamilyTree, p: Person): Family | undefined {
  const links = p.parentLinks
  const link = links.find((l) => l.pedigree === 'birth') ?? links.find((l) => !l.pedigree) ?? links[0]
  return link && tree.families.get(link.familyId)
}

export function parentsOf(tree: FamilyTree, p: Person): { father?: Person; mother?: Person } {
  const f = parentFamily(tree, p)
  return {
    father: f?.husbandId ? tree.people.get(f.husbandId) : undefined,
    mother: f?.wifeId ? tree.people.get(f.wifeId) : undefined,
  }
}

export function spouseIn(tree: FamilyTree, f: Family, p: Person): Person | undefined {
  const id = f.husbandId === p.id ? f.wifeId : f.husbandId
  return id ? tree.people.get(id) : undefined
}

/** The surname someone was born with, when they are shown by another one */
export const birthSurnameOf = (p: Person) => p.otherNames.find((n) => n.kind === 'birth')?.surname

export function initials(p: Person): string {
  const parts = [p.name.given, p.name.surname].filter(Boolean).map((s) => [...s][0])
  return (parts.length ? parts.join('') : ([...p.name.full][0] ?? '?')).toUpperCase()
}

/** Person with the deepest known ancestry, preferring the first in the file on ties. */
export function suggestCenter(tree: FamilyTree): string {
  const depth = new Map<string, number>()
  for (const start of tree.people.values()) {
    // Explicit stack: long lines would overflow recursion, and bad files can contain loops.
    const stack: [Person, boolean][] = [[start, false]]
    while (stack.length) {
      const [p, done] = stack.pop()!
      const { father, mother } = parentsOf(tree, p)
      if (done) {
        depth.set(
          p.id,
          1 + Math.max(0, father ? (depth.get(father.id) ?? 0) : 0, mother ? (depth.get(mother.id) ?? 0) : 0),
        )
      } else if (!depth.has(p.id)) {
        depth.set(p.id, 0)
        stack.push([p, true])
        if (father && !depth.has(father.id)) stack.push([father, false])
        if (mother && !depth.has(mother.id)) stack.push([mother, false])
      }
    }
  }
  let best = ''
  for (const [id] of tree.people) if (!best || depth.get(id)! > depth.get(best)!) best = id
  return best
}
