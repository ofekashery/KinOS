import type { FamilyTree, Person } from './types'

export const normalize = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/ł/g, 'l')
    .replace(/ø/g, 'o')
    .replace(/đ/g, 'd')
    .replace(/ß/g, 'ss')
    .replace(/æ/g, 'ae')
    .replace(/œ/g, 'oe')
    .replace(/['’"״׳]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

interface Entry {
  person: Person
  name: string
  words: string[]
  years: string[]
}

export class PeopleIndex {
  private readonly entries: Entry[]
  constructor(tree: FamilyTree) {
    this.entries = [...tree.people.values()].map((person) => {
      const names = [person.name, ...person.otherNames].flatMap((n) => [n.full, n.nickname ?? ''])
      return {
        person,
        name: normalize(person.name.full),
        words: normalize(names.join(' ')).split(' '),
        years: [person.birth, person.death]
          .map((e) => e?.date?.from)
          .filter((n) => n !== undefined)
          .map((n) => String(Math.floor(n / 10000))),
      }
    })
  }

  /** Every word must match the start of a name, or of a birth or death year. */
  find(query: string, limit = 40, boost?: (id: string) => boolean): Person[] {
    const q = normalize(query)
    if (!q) return []
    const terms = q.split(' ')
    const hits: { e: Entry; score: number }[] = []
    for (const e of this.entries) {
      if (
        !terms.every(
          (t) =>
            e.words.some((w) => w.startsWith(t)) || (/^\d+$/.test(t) && e.years.some((y) => y.startsWith(t))),
        )
      )
        continue
      const score = (e.name === q ? 4 : e.name.startsWith(q) ? 2 : 0) + (boost?.(e.person.id) ? 1 : 0)
      hits.push({ e, score })
    }
    return hits
      .sort((a, b) => b.score - a.score || a.e.name.localeCompare(b.e.name))
      .slice(0, limit)
      .map((h) => h.e.person)
  }
}
