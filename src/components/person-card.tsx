import {
  CameraIcon,
  ChevronRightIcon,
  LocateFixedIcon,
  PencilIcon,
  PlusIcon,
  SplitIcon,
  StarIcon,
  Trash2Icon,
  UnlinkIcon,
  XIcon,
} from 'lucide-react'
import { type ReactNode, useMemo, useRef, useState } from 'react'
import type { EditRequest } from '@/components/edit-dialog'
import { MediaButton, stage, titleOf } from '@/components/media'
import { Avatar, lifespanOf } from '@/components/person-picker'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import type { FactRef, MediaOwner, Relation } from '@/gedcom/edit'
import { useTree } from '@/data/tree-context'
import { isImage } from '@/media/kind'
import { parentsOf, spouseIn } from '@/model/family'
import { QUALITY } from '@/model/quality'
import type { Citation, FamilyTree, LifeEvent, Media, Person } from '@/model/types'

interface Props {
  tree: FamilyTree
  person: Person
  center: Person
  relation?: string
  /** How many times this person appears in the current view */
  positions: number
  view: 'fan' | 'tree'
  onShow(): void
  onCenter(): void
  onOpen(id: string): void
  onEdit(request: EditRequest): void
  onClose(): void
}

export function PersonCard({
  tree,
  person,
  center,
  relation,
  positions,
  view,
  onShow,
  onCenter,
  onOpen,
  onEdit,
  onClose,
}: Props) {
  const isCenter = person.id === center.id
  const centerName = center.name.given.split(' ')[0] || center.name.full
  const sources = useMemo(() => collectSources(tree, person), [tree, person])
  const notes = person.notes

  return (
    <aside
      aria-label={person.name.full}
      className="absolute inset-x-2 bottom-2 z-20 flex h-[62dvh] flex-col overflow-hidden rounded-2xl bg-card shadow-panel duration-300 animate-in fade-in slide-in-from-right-6 motion-reduce:animate-none md:inset-y-3 md:right-3 md:left-auto md:h-auto md:w-[420px]"
    >
      <Button
        variant="ghost"
        size="icon"
        aria-label="Close"
        onClick={onClose}
        className="absolute top-3 right-3 z-10 rounded-full"
      >
        <XIcon />
      </Button>
      <div className="flex-1 overflow-y-auto overscroll-contain px-5 py-8">
        <header className="flex items-center gap-4 pe-8">
          <ProfilePhoto key={person.id} person={person} />
          <div className="min-w-0">
            <h2 className="font-serif text-3xl leading-[1.1] text-balance">
              <bdi>{person.name.full}</bdi>
            </h2>
            <p className="mt-1.5 text-sm text-muted-foreground first-letter:uppercase">
              {[isCenter ? 'Center of this tree' : relation, lifespanOf(person)]
                .filter(Boolean)
                .join(' · ') || 'No dates recorded'}
            </p>
          </div>
        </header>
        {(
          [
            [person.sex === 'F' ? 'Maiden name' : 'Birth name', 'birth'],
            ['Also married as', 'married'],
            ['Formerly', 'former'],
            ['Also known as', undefined],
          ] as const
        ).map(([label, kind]) => {
          const names = person.otherNames.filter((n) => n.kind === kind)
          return (
            names.length > 0 && (
              <p key={label} className="mt-4 text-sm text-muted-foreground [&+p]:mt-1">
                {label}{' '}
                {names.map((n, i) => (
                  <span key={n.full}>
                    {i > 0 && ', '}
                    <bdi className="text-foreground">{n.full}</bdi>
                  </span>
                ))}
              </p>
            )
          )
        })}

        <div className="mt-5 flex gap-2">
          {!isCenter && (
            <Button className="flex-1" size="lg" title="Center on this person" onClick={onCenter}>
              Center here
            </Button>
          )}
          <Button
            className={isCenter ? 'flex-1' : undefined}
            size={isCenter ? 'lg' : 'icon-lg'}
            variant="secondary"
            aria-label={`Edit ${person.name.full}`}
            title="Edit"
            onClick={() => onEdit({ type: 'person', id: person.id })}
          >
            <PencilIcon /> {isCenter && 'Edit'}
          </Button>
          {positions > 0 && (
            <Button
              size="icon-lg"
              variant="secondary"
              aria-label={`Show ${person.name.full} in the tree`}
              title="Show in tree"
              onClick={onShow}
            >
              <LocateFixedIcon />
            </Button>
          )}
        </div>
        {positions > 1 && (
          <button
            type="button"
            onClick={onShow}
            className="mt-2 flex w-full items-center gap-2 rounded-lg bg-secondary px-3 py-2.5 text-start text-sm hover:bg-accent"
          >
            <SplitIcon className="size-4 text-muted-foreground" aria-hidden />
            <span className="flex-1">
              {view === 'fan' ? (
                <>
                  {positions} family lines to <bdi>{centerName}</bdi>
                </>
              ) : (
                `Appears ${positions} times in this view`
              )}
            </span>
            <span className="text-xs text-muted-foreground">Show next</span>
            <ChevronRightIcon className="size-4 text-muted-foreground rtl:rotate-180" aria-hidden />
          </button>
        )}
        {positions === 0 && (
          <p className="mt-2 text-sm text-muted-foreground">
            {view === 'fan' ? (
              <>
                Not a direct ancestor of <bdi>{centerName}</bdi>. Switch to Family tree to see more relatives.
              </>
            ) : (
              <>
                No family link to <bdi>{centerName}</bdi> was found, so not in this view.
              </>
            )}
          </p>
        )}

        <Tabs key={person.id} defaultValue="story" className="mt-2 gap-3">
          <TabsList className="h-9! w-full rounded-full">
            {['Story', 'Family', 'Sources', 'Notes'].map((t) => (
              <TabsTrigger key={t} value={t.toLowerCase()} className="rounded-full">
                {t}
              </TabsTrigger>
            ))}
          </TabsList>
          <TabsContent value="story">
            <Story tree={tree} person={person} onOpen={onOpen} />
          </TabsContent>
          <TabsContent value="family">
            <FamilyTab tree={tree} person={person} onOpen={onOpen} onEdit={onEdit} />
          </TabsContent>
          <TabsContent value="sources">
            {sources.length ? (
              <ul className="mb-6 space-y-5">
                {sources.map((s) => (
                  <li key={s.key}>
                    <h3 className="font-medium" dir="auto">
                      {s.title}
                    </h3>
                    {s.byline && (
                      <p className="text-muted-foreground" dir="auto">
                        {s.byline}
                      </p>
                    )}
                    {s.media.length > 0 && (
                      <ul className="mt-2 space-y-1">
                        {s.media.map((m, i) => (
                          <li key={i}>
                            <MediaButton media={m} />
                          </li>
                        ))}
                      </ul>
                    )}
                    <ul className="mt-2 space-y-2 border-s ps-3">
                      {s.uses.map((u, i) => (
                        <li key={i}>
                          <div className="flex items-start gap-1">
                            <div className="min-w-0 flex-1 break-words">
                              <span>{u.supports}</span>
                              <span className="text-muted-foreground">
                                {[
                                  u.citation.page,
                                  u.citation.quality !== undefined && QUALITY[u.citation.quality],
                                ]
                                  .filter(Boolean)
                                  .map((x) => ` · ${x}`)}
                              </span>
                            </div>
                            <IconButton
                              label={`Edit source of ${u.supports}: ${s.title}`}
                              onClick={() =>
                                onEdit({
                                  type: 'source',
                                  id: person.id,
                                  use: {
                                    at: u.at,
                                    index: u.index,
                                    supports: u.supports,
                                  },
                                })
                              }
                            >
                              <PencilIcon />
                            </IconButton>
                          </div>
                          {u.citation.text && (
                            <LongText text={u.citation.text} className="mt-1 text-muted-foreground" />
                          )}
                          {u.citation.media.map((m, j) => (
                            <div key={j} className="mt-1">
                              <MediaButton media={m} />
                            </div>
                          ))}
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            ) : (
              <Empty>No sources are recorded for this person.</Empty>
            )}
            <Button
              variant="secondary"
              size="lg"
              className="w-full"
              onClick={() => onEdit({ type: 'source', id: person.id })}
            >
              <PlusIcon /> Add a source
            </Button>
            <Files tree={tree} person={person} />
          </TabsContent>
          <TabsContent value="notes">
            {notes.length ? (
              <div className="space-y-5">
                {notes.map((t, i) => (
                  <LongText key={i} text={t} limit={3000} className="leading-relaxed" />
                ))}
              </div>
            ) : (
              <Empty>No notes are recorded for this person.</Empty>
            )}
          </TabsContent>
        </Tabs>
      </div>
    </aside>
  )
}

const Empty = ({ children }: { children: ReactNode }) => (
  <p className="py-6 text-center text-muted-foreground">{children}</p>
)

function LongText({ text, limit = 260, className }: { text: string; limit?: number; className?: string }) {
  const [all, setAll] = useState(false)
  const long = text.length > limit * 1.2
  return (
    <div className={className}>
      <p dir="auto" className="break-words whitespace-pre-line">
        {long && !all ? `${text.slice(0, limit).trimEnd()}…` : text}
      </p>
      {long && (
        <button
          type="button"
          onClick={() => setAll(!all)}
          className="mt-1 font-medium text-foreground underline underline-offset-4"
        >
          {all ? 'Show less' : 'Read more'}
        </button>
      )}
    </div>
  )
}

interface Photo {
  media: Media
  at: MediaOwner
  /** What it belongs to, when that is not the person in general */
  about?: string
}

function photosOf(tree: FamilyTree, person: Person): Photo[] {
  const from = (at: MediaOwner, media: Media[], about?: string) => media.map((m) => ({ media: m, at, about }))
  const { id } = person
  return [
    ...from({ record: 'INDI', id }, person.media),
    ...person.events.flatMap((e, event) => from({ record: 'INDI', id, event }, e.media, e.label)),
    ...person.spouseFamilyIds.flatMap((familyId) => {
      const f = tree.families.get(familyId)!
      return [
        ...from({ record: 'FAM', id: familyId }, f.media, 'Family'),
        ...f.events.flatMap((e, event) => from({ record: 'FAM', id: familyId, event }, e.media, e.label)),
      ]
    }),
  ]
}

/** The photo at the top of the card. A click chooses another one. */
function ProfilePhoto({ person }: { person: Person }) {
  const { edit } = useTree()
  const input = useRef<HTMLInputElement>(null)
  const [failed, setFailed] = useState(false)
  const label = person.photo ? 'Change the profile photo' : 'Add a profile photo'
  const choose = async (list: File[]) => {
    const [photo] = await stage(list)
    if (!photo) return
    edit(
      `${person.photo ? 'Change' : 'Add'} photo of ${person.name.full}`,
      (e) =>
        e.setProfilePhoto(person.id, e.addMedia({ record: 'INDI', id: person.id }, photo.path, photo.title)),
      new Map([[photo.path, photo.blob]]),
    )
  }
  return (
    <div className="shrink-0">
      <button
        type="button"
        aria-label={label}
        title={label}
        onClick={() => input.current?.click()}
        className="group relative block rounded-full"
      >
        <Avatar person={person} className="size-16 text-2xl" />
        <span
          aria-hidden
          className="absolute -right-1 -bottom-1 grid size-6 place-items-center rounded-full border bg-card text-muted-foreground opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
        >
          <CameraIcon className="size-3.5" />
        </span>
      </button>
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          setFailed(false)
          choose([...(e.target.files ?? [])]).catch(() => setFailed(true))
          e.target.value = ''
        }}
      />
      {failed && (
        <p role="alert" className="mt-1 w-16 text-center text-xs text-destructive">
          Could not be added
        </p>
      )}
    </div>
  )
}

/** Photos and documents that are not part of a source */
function Files({ tree, person }: { tree: FamilyTree; person: Person }) {
  const { edit } = useTree()
  const input = useRef<HTMLInputElement>(null)
  const photos = photosOf(tree, person)
  const name = person.name.full
  const [failed, setFailed] = useState(false)
  const add = async (list: File[]) => {
    const files = await stage(list)
    if (!files.length) return
    edit(
      files.length === 1 ? `Add ${files[0].title}` : `Add ${files.length} files`,
      (e) => files.forEach((f) => e.addMedia({ record: 'INDI', id: person.id }, f.path, f.title)),
      new Map(files.map((f) => [f.path, f.blob])),
    )
  }
  return (
    <section className="mt-8">
      <h3 className="mb-3 font-serif text-xl">Photos and files</h3>
      {photos.length > 0 && (
        <ul className="mb-4 grid grid-cols-3 gap-x-2 gap-y-3">
          {photos.map(({ media, at, about }, i) => {
            const own = at.record === 'INDI' && at.event === undefined
            const isProfile = media === person.photo
            return (
              <li key={i} className="min-w-0">
                <MediaButton media={media} tile />
                <div className="mt-1 flex items-center">
                  <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground" dir="auto">
                    {isProfile ? 'Profile photo' : (about ?? titleOf(media))}
                  </span>
                  {own && isImage(media) && !isProfile && (
                    <IconButton
                      label={`Use as profile photo: ${titleOf(media)}`}
                      onClick={() =>
                        edit(`Change photo of ${name}`, (e) => e.setProfilePhoto(person.id, media.link))
                      }
                    >
                      <StarIcon />
                    </IconButton>
                  )}
                  <IconButton
                    label={`Remove ${titleOf(media)}`}
                    onClick={() => edit(`Remove ${titleOf(media)}`, (e) => e.removeMedia(at, media.link))}
                  >
                    <Trash2Icon />
                  </IconButton>
                </div>
              </li>
            )
          })}
        </ul>
      )}
      <input
        ref={input}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          setFailed(false)
          add([...(e.target.files ?? [])]).catch(() => setFailed(true))
          e.target.value = ''
        }}
      />
      <Button variant="secondary" size="lg" className="w-full" onClick={() => input.current?.click()}>
        <PlusIcon /> Add photos or files
      </Button>
      {failed && (
        <p role="alert" className="mt-2 text-center text-destructive">
          These files could not be added.
        </p>
      )}
    </section>
  )
}

interface Entry {
  key: string
  event: LifeEvent
  label: string
  other?: Person
}

function Story({ tree, person, onOpen }: { tree: FamilyTree; person: Person; onOpen(id: string): void }) {
  const entries = useMemo(() => {
    const list: Entry[] = person.events
      // Some sites export a residence that only holds contact details, which leaves nothing to show.
      .filter(
        (e) => e.type !== 'RESI' || e.date || e.place || e.detail || e.notes.length || e.citations.length,
      )
      .map((event, i) => ({
        key: `p${i}`,
        event,
        label: event.label,
      }))
    for (const id of person.spouseFamilyIds) {
      const f = tree.families.get(id)!
      const spouse = spouseIn(tree, f, person)
      f.events.forEach((event, i) =>
        list.push({
          key: `${id}-${i}`,
          event,
          label: event.label,
          other: spouse,
        }),
      )
      for (const childId of f.childIds) {
        const child = tree.people.get(childId)!
        if (child.birth?.date && child.birth.type === 'BIRT') {
          const kind = child.sex === 'M' ? 'son' : child.sex === 'F' ? 'daughter' : 'child'
          const { date, place, label, type } = child.birth
          list.push({
            key: `c${childId}`,
            event: { type, label, date, place, notes: [], citations: [], media: [] },
            label: `Birth of ${kind}`,
            other: child,
          })
        }
      }
    }
    const rank = (e: Entry) => {
      if (e.event.date?.from !== undefined) return e.event.date.from
      if (e.event.type === 'BIRT' && !e.key.startsWith('c')) return -Infinity
      return ['DEAT', 'BURI', 'CREM'].includes(e.event.type) ? 99999997 : 99999998
    }
    return list.sort((a, b) => rank(a) - rank(b))
  }, [tree, person])

  return (
    <>
      {person.notes[0] && <LongText text={person.notes[0]} className="mb-6 text-[15px] leading-relaxed" />}
      <h3 className="mb-4 font-serif text-xl">Life events</h3>
      {entries.length ? (
        <ol className="ms-1 border-s">
          {entries.map(({ key, event, label, other }) => (
            <li key={key} className="relative ps-5 pb-6 last:pb-0">
              <span
                aria-hidden
                className="absolute top-1.5 -start-[4.5px] size-2 rounded-full border border-ring bg-card"
              />
              {(event.date || event.place) && (
                <p className="text-xs text-muted-foreground">
                  {event.date?.text}
                  {event.date && event.place && ' · '}
                  <bdi>{event.place}</bdi>
                </p>
              )}
              <p className="mt-0.5 font-medium">
                {label}
                {other && (
                  <>
                    {label.startsWith('Birth of') ? ' ' : ' · '}
                    <PersonLink person={other} onOpen={onOpen} />
                  </>
                )}
              </p>
              {event.detail && (
                <p>
                  <bdi>{event.detail}</bdi>
                </p>
              )}
              {event.notes.map((n, i) => (
                <LongText key={i} text={n} className="mt-1 text-muted-foreground" />
              ))}
              {event.citations.length > 0 && (
                <p className="mt-1 text-xs text-muted-foreground">
                  {event.citations.length === 1 ? '1 source' : `${event.citations.length} sources`}
                </p>
              )}
            </li>
          ))}
        </ol>
      ) : (
        <Empty>No life events are recorded for this person.</Empty>
      )}
    </>
  )
}

const PersonLink = ({ person, onOpen }: { person: Person; onOpen(id: string): void }) => (
  <button
    type="button"
    onClick={() => onOpen(person.id)}
    className="underline decoration-border underline-offset-4 hover:decoration-foreground"
  >
    <bdi>{person.name.full}</bdi>
  </button>
)

const PEDIGREE: Record<string, string> = {
  adopted: 'Adoptive',
  foster: 'Foster',
  step: 'Step',
  sealing: 'Sealing',
}

interface Group {
  key: string
  title: string
  people: Person[]
  /** Buttons beside the title */
  actions?: ReactNode
  /** Set for children, who can each be unlinked */
  unlinkFrom?: string
}

function FamilyTab({
  tree,
  person,
  onOpen,
  onEdit,
}: {
  tree: FamilyTree
  person: Person
  onOpen(id: string): void
  onEdit(request: EditRequest): void
}) {
  const get = (ids: (string | undefined)[]) =>
    ids.flatMap((id) => (id && id !== person.id ? (tree.people.get(id) ?? []) : []))
  const groups: Group[] = []
  const siblings = new Map<string, Person>()
  for (const link of person.parentLinks) {
    const f = tree.families.get(link.familyId)!
    const kind = link.pedigree && PEDIGREE[link.pedigree]
    groups.push({
      key: `parents-${f.id}`,
      title: kind ? `${kind} parents` : 'Parents',
      people: get([f.husbandId, f.wifeId]),
      actions: (
        <IconButton
          label="Remove the link to these parents"
          onClick={() =>
            onEdit({
              type: 'unlink',
              familyId: f.id,
              id: person.id,
              role: 'child',
            })
          }
        >
          <UnlinkIcon />
        </IconButton>
      ),
    })
    for (const s of get(f.childIds)) siblings.set(s.id, s)
  }
  groups.push({
    key: 'siblings',
    title: 'Siblings',
    people: [...siblings.values()],
  })
  for (const id of person.spouseFamilyIds) {
    const f = tree.families.get(id)!
    const spouse = spouseIn(tree, f, person)
    groups.push({
      key: `spouse-${id}`,
      title: f.events.some((e) => e.type === 'MARR') ? 'Spouse' : 'Partner',
      people: spouse ? [spouse] : [],
      actions: spouse && (
        <>
          <IconButton
            label={`Edit marriage with ${spouse.name.full}`}
            onClick={() => onEdit({ type: 'family', id })}
          >
            <PencilIcon />
          </IconButton>
          <IconButton
            label={`Remove the link to ${spouse.name.full}`}
            onClick={() =>
              onEdit({
                type: 'unlink',
                familyId: id,
                id: spouse.id,
                role: 'partner',
              })
            }
          >
            <UnlinkIcon />
          </IconButton>
        </>
      ),
    })
    const several = person.spouseFamilyIds.length > 1 && spouse
    groups.push({
      key: `children-${id}`,
      title: several ? `Children with ${spouse.name.given || spouse.name.full}` : 'Children',
      people: get(f.childIds),
      unlinkFrom: id,
      actions: !spouse && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() =>
            onEdit({
              type: 'relative',
              relation: 'partner',
              id: person.id,
              familyId: id,
            })
          }
        >
          <PlusIcon /> Other parent
        </Button>
      ),
    })
  }
  const filled = groups.filter((g) => g.people.length)
  return (
    <div className="space-y-6">
      {!filled.length && <Empty>No family members are recorded for this person.</Empty>}
      {filled.map((g) => (
        <section key={g.key}>
          <div className="mb-1 flex items-center">
            <h3 className="flex-1 font-serif text-xl">{g.title}</h3>
            {g.actions}
          </div>
          <ul className="-mx-2">
            {g.people.map((p) => (
              <li key={p.id} className="flex items-center rounded-lg pe-2 hover:bg-muted">
                <button
                  type="button"
                  onClick={() => onOpen(p.id)}
                  className="flex min-w-0 flex-1 items-center gap-3 rounded-lg p-2 text-start"
                >
                  <Avatar person={p} />
                  <span className="min-w-0">
                    <span className="block truncate">
                      <bdi>{p.name.full}</bdi>
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {lifespanOf(p) || 'No dates recorded'}
                    </span>
                  </span>
                </button>
                {g.unlinkFrom && (
                  <IconButton
                    label={`Remove the link to ${p.name.full}`}
                    onClick={() =>
                      onEdit({
                        type: 'unlink',
                        familyId: g.unlinkFrom!,
                        id: p.id,
                        role: 'child',
                      })
                    }
                  >
                    <UnlinkIcon />
                  </IconButton>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="secondary" size="lg" className="w-full" />}>
          <PlusIcon /> Add a relative
        </DropdownMenuTrigger>
        <AddRelativeMenu tree={tree} person={person} onEdit={onEdit} />
      </DropdownMenu>
    </div>
  )
}

/** The choices of an "add" button. Parents are offered only while they are missing. */
export function AddRelativeMenu({
  tree,
  person,
  onEdit,
}: {
  tree: FamilyTree
  person: Person
  onEdit(request: EditRequest): void
}) {
  const { father, mother } = parentsOf(tree, person)
  const add = (relation: Relation, label: string) => (
    <DropdownMenuItem onClick={() => onEdit({ type: 'relative', relation, id: person.id })}>
      {label}
    </DropdownMenuItem>
  )
  return (
    <DropdownMenuContent className="w-52">
      {!father && add('father', 'Father')}
      {!mother && add('mother', 'Mother')}
      {add('partner', 'Partner')}
      {add('child', 'Child')}
      {add('sibling', 'Brother or sister')}
    </DropdownMenuContent>
  )
}

const IconButton = ({
  label,
  onClick,
  children,
}: {
  label: string
  onClick(): void
  children: ReactNode
}) => (
  <Button
    variant="ghost"
    size="icon-sm"
    aria-label={label}
    title={label}
    onClick={onClick}
    className="text-muted-foreground"
  >
    {children}
  </Button>
)

interface SourceUse {
  supports: string
  citation: Citation
  at: FactRef
  index: number
}

function collectSources(tree: FamilyTree, person: Person) {
  const usesOf = (at: FactRef, supports: string, citations: Citation[]): SourceUse[] =>
    citations.map((citation, index) => ({ supports, citation, at, index }))
  const uses = [
    ...usesOf({ record: 'INDI', id: person.id }, 'This person', person.citations),
    ...person.events.flatMap((e, event) =>
      usesOf({ record: 'INDI', id: person.id, event }, e.label, e.citations),
    ),
    ...person.spouseFamilyIds.flatMap((id) => {
      const f = tree.families.get(id)!
      return [
        ...usesOf({ record: 'FAM', id }, 'Family', f.citations),
        ...f.events.flatMap((e, event) => usesOf({ record: 'FAM', id, event }, e.label, e.citations)),
      ]
    }),
  ]
  const groups = new Map<
    string,
    { key: string; title: string; byline: string; media: Media[]; uses: SourceUse[] }
  >()
  for (const u of uses) {
    const source = u.citation.sourceId ? tree.sources.get(u.citation.sourceId) : undefined
    const title = source?.title ?? u.citation.title ?? 'Source missing from the file'
    const key = u.citation.sourceId ?? title
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        title,
        byline: [source?.author, source?.publication, source?.repository].filter(Boolean).join(' · '),
        media: source?.media ?? [],
        uses: [],
      })
    }
    groups.get(key)!.uses.push(u)
  }
  return [...groups.values()]
}
