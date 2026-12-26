import { normalize } from './search'
import type { FamilyTree } from './types'

interface Option {
  text: string
  key: string
}
export type SuggestionKind = 'given' | 'surname' | 'place'
type Suggestions = Record<SuggestionKind, Option[]>

const cache = new WeakMap<FamilyTree, Suggestions>()

/** Names and places that are already in the tree, the most used ones first */
function suggestionsIn(tree: FamilyTree): Suggestions {
  const known = cache.get(tree)
  if (known) return known
  const counts = { given: new Map(), surname: new Map(), place: new Map() } as Record<
    SuggestionKind,
    Map<string, number>
  >
  const add = (kind: SuggestionKind, text: string | undefined) => {
    if (text) counts[kind].set(text, (counts[kind].get(text) ?? 0) + 1)
  }
  for (const p of tree.people.values()) {
    add('given', p.name.given)
    for (const s of new Set([p.name, ...p.otherNames].map((n) => n.surname))) add('surname', s)
  }
  for (const r of [...tree.people.values(), ...tree.families.values()])
    for (const e of r.events) add('place', e.place)
  const ranked = (kind: SuggestionKind) =>
    [...counts[kind]]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([text]) => ({ text, key: normalize(text) }))
  const all = { given: ranked('given'), surname: ranked('surname'), place: ranked('place') }
  cache.set(tree, all)
  return all
}

/** Every typed word must start a word of the suggestion. */
export function suggest(tree: FamilyTree, kind: SuggestionKind, typed: string, limit = 6): string[] {
  const q = normalize(typed)
  if (!q) return []
  const terms = q.split(' ')
  const found = suggestionsIn(tree)[kind].filter((o) => {
    const words = o.key.split(' ')
    return terms.every((t) => words.some((w) => w.startsWith(t)))
  })
  // Already written exactly this way, so there is nothing left to offer for it.
  const text = typed.trim()
  return [...found.filter((o) => o.key.startsWith(q)), ...found.filter((o) => !o.key.startsWith(q))]
    .map((o) => o.text)
    .filter((t) => t !== text)
    .slice(0, limit)
}
