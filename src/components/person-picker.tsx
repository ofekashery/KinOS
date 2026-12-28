import { useMemo, useState } from 'react'
import { useSmallPhoto } from '@/components/media'
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { lifespan } from '@/gedcom/dates'
import { initials, birthSurnameOf } from '@/model/family'
import type { PeopleIndex } from '@/model/search'
import type { Person } from '@/model/types'
import { cn } from '@/lib/utils'

export function Avatar({ person, className }: { person: Person; className?: string }) {
  const photo = useSmallPhoto(person.photo)
  return (
    <span
      aria-hidden
      className={cn(
        'grid size-9 shrink-0 place-items-center overflow-hidden rounded-full bg-muted font-serif text-sm text-muted-foreground italic',
        className,
      )}
    >
      {photo ? <img src={photo} alt="" className="size-full object-cover" /> : initials(person)}
    </span>
  )
}

export const lifespanOf = (p: Person) => lifespan(p.birth?.date, p.death?.date, p.isDeceased)

interface Props {
  index: PeopleIndex
  placeholder: string
  onPick(person: Person): void
  /** Shown before anything is typed */
  suggestions?: Person[]
  describe?(person: Person): string | undefined
  boost?(id: string): boolean
  selectedId?: string
  autoFocus?: boolean
  className?: string
}

export function PersonPicker({
  index,
  placeholder,
  onPick,
  suggestions = [],
  describe,
  boost,
  selectedId,
  autoFocus,
  className,
}: Props) {
  const [query, setQuery] = useState('')
  const results = useMemo(
    () => (query.trim() ? index.find(query, 40, boost) : suggestions),
    [index, query, boost, suggestions],
  )
  return (
    <Command shouldFilter={false} loop className={cn('bg-card', className)}>
      <CommandInput
        value={query}
        onValueChange={setQuery}
        placeholder={placeholder}
        aria-label={placeholder}
        autoFocus={autoFocus}
        dir="auto"
      />
      <CommandList className="max-h-80 pt-1">
        {query.trim() && (
          <CommandEmpty className="text-muted-foreground">No one matches “{query.trim()}”.</CommandEmpty>
        )}
        {results.map((p) => (
          <CommandItem
            key={p.id}
            value={p.id}
            data-checked={p.id === selectedId}
            onSelect={() => onPick(p)}
            className="gap-3 py-2"
          >
            <Avatar person={p} />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-serif text-base leading-tight">
                <bdi>{p.name.full}</bdi>
              </span>
              <span className="block truncate text-xs text-muted-foreground">
                {[
                  describe?.(p),
                  // Explains a match on the birth name.
                  birthSurnameOf(p) && `${p.sex === 'F' ? 'Maiden' : 'Birth'} name ${birthSurnameOf(p)}`,
                  lifespanOf(p),
                  p.birth?.place,
                ]
                  .filter(Boolean)
                  .join(' · ') || 'No dates recorded'}
              </span>
            </span>
          </CommandItem>
        ))}
      </CommandList>
    </Command>
  )
}
