import { Autocomplete } from '@base-ui/react/autocomplete'
import type { ComponentProps } from 'react'
import { Input } from '@/components/ui/input'
import { useTree } from '@/data/tree-context'
import { suggest, type SuggestionKind } from '@/model/suggest'

/** A text field that offers names or places from this tree. Any other text is fine too. */
export function SuggestInput({
  kind,
  value,
  onText,
  ...props
}: { kind: SuggestionKind; value: string; onText(s: string): void } & Omit<
  ComponentProps<typeof Input>,
  'value' | 'onChange'
>) {
  const { open } = useTree()
  const items = suggest(open!.tree, kind, value)
  return (
    <Autocomplete.Root items={items} mode="none" value={value} onValueChange={(v) => onText(v)}>
      <Autocomplete.Input render={<Input autoComplete="off" {...props} />} />
      {items.length > 0 && (
        <Autocomplete.Portal>
          <Autocomplete.Positioner align="start" sideOffset={4} className="isolate z-50 outline-none">
            <Autocomplete.Popup className="max-h-(--available-height) w-(--anchor-width) min-w-40 overflow-y-auto rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10">
              <Autocomplete.List>
                {(item: string) => (
                  <Autocomplete.Item
                    key={item}
                    value={item}
                    dir="auto"
                    className="cursor-default truncate rounded-md px-2 py-1.5 text-base outline-none select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground md:text-sm"
                  >
                    {item}
                  </Autocomplete.Item>
                )}
              </Autocomplete.List>
            </Autocomplete.Popup>
          </Autocomplete.Positioner>
        </Autocomplete.Portal>
      )}
    </Autocomplete.Root>
  )
}
