import { PaperclipIcon, PlusIcon, Trash2Icon, TriangleAlertIcon, Undo2Icon } from 'lucide-react'
import { type ComponentProps, type FormEvent, type ReactNode, useId, useMemo, useRef, useState } from 'react'
import { MediaButton, stage } from '@/components/media'
import { Avatar, lifespanOf, PersonPicker } from '@/components/person-picker'
import { SuggestInput } from '@/components/suggest-input'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useTree } from '@/data/tree-context'
import { parseDate, readDateInput } from '@/gedcom/dates'
import {
  blankPerson,
  cannotRelate,
  type CitationDraft,
  type EventDraft,
  type FactRef,
  GedcomEditor,
  hasDetail,
  isCustom,
  type MediaOwner,
  type PersonDraft,
  relate,
  type Relation,
  type SourceDraft,
} from '@/gedcom/edit'
import { FAMILY_EVENTS, PERSON_EVENTS } from '@/gedcom/parse'
import { cn } from '@/lib/utils'
import { birthSurnameOf, parentFamily, spouseIn } from '@/model/family'
import { QUALITY } from '@/model/quality'
import type { PeopleIndex } from '@/model/search'
import type { SuggestionKind } from '@/model/suggest'
import type { Family, FamilyTree, Media, Person } from '@/model/types'

export type EditRequest =
  | { type: 'person'; id: string }
  | { type: 'relative'; relation: Relation; id: string; familyId?: string }
  | { type: 'family'; id: string }
  /** With `use`, an existing source of one fact; without it, a new one for this person */
  | { type: 'source'; id: string; use?: { at: FactRef; index: number; supports: string } }
  | { type: 'unlink'; familyId: string; id: string; role: 'child' | 'partner' }

interface Props {
  request: EditRequest
  describe(p: Person): string | undefined
  onClose(): void
  /** A relative was added, or linked to this family */
  onAdded(personId: string): void
  /** The person whose card was open no longer exists */
  onDeleted(): void
}

export function EditDialog({ request, describe, onClose, onAdded, onDeleted }: Props) {
  const { open } = useTree()
  const { tree, index, saved } = open!
  const [changed, setChanged] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const close = () => (changed ? setLeaving(true) : onClose())
  const shared = {
    tree,
    text: saved.text,
    onClose: close,
    onDone: onClose,
    onChanged: () => setChanged(true),
  }

  return (
    <Dialog open disablePointerDismissal onOpenChange={(o) => !o && close()}>
      <DialogContent
        className={cn(
          'flex max-h-[88dvh] flex-col gap-0 overflow-hidden p-0',
          request.type === 'unlink' ? 'sm:max-w-sm' : 'sm:max-w-lg',
        )}
      >
        {request.type === 'person' && <EditPerson {...shared} id={request.id} onDeleted={onDeleted} />}
        {request.type === 'relative' && (
          <AddRelative {...shared} index={index} describe={describe} request={request} onAdded={onAdded} />
        )}
        {request.type === 'family' && <EditFamily {...shared} id={request.id} />}
        {request.type === 'source' &&
          (request.use ? (
            <EditSource {...shared} use={request.use} />
          ) : (
            <AddSource {...shared} id={request.id} />
          ))}
        {request.type === 'unlink' && <Unlink {...shared} request={request} />}
        {leaving && (
          <div
            role="alertdialog"
            aria-label="Discard your changes?"
            className="absolute inset-0 z-10 grid place-items-center bg-popover/95 p-6"
          >
            <div className="text-center">
              <p className="font-serif text-2xl">Discard your changes?</p>
              <p className="mt-1 text-muted-foreground">What you typed here will not be added to the tree.</p>
              <div className="mt-5 flex justify-center gap-2">
                <Button variant="outline" autoFocus onClick={() => setLeaving(false)}>
                  Keep editing
                </Button>
                <Button variant="destructive" onClick={onClose}>
                  Discard
                </Button>
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

interface Shared {
  tree: FamilyTree
  text: string
  /** Asks first when something was typed */
  onClose(): void
  onDone(): void
  onChanged(): void
}

// --- forms

function EditPerson({
  tree,
  text,
  id,
  onClose,
  onDone,
  onChanged,
  onDeleted,
}: Shared & { id: string; onDeleted(): void }) {
  const { edit } = useTree()
  const person = tree.people.get(id)!
  const [draft, setDraft] = useState(() => new GedcomEditor(text).personDraft(id))
  const [deleting, setDeleting] = useState(false)
  const name = person.name.full

  if (deleting) {
    return (
      <Form
        title={`Delete ${name}?`}
        description="This person and the links to them will be removed from the tree. Their relatives stay. You can undo this."
        action="Delete person"
        destructive
        onCancel={() => setDeleting(false)}
        onSubmit={() => {
          edit(`Delete ${name}`, (e) => e.deletePerson(id))
          onDeleted()
          onDone()
        }}
      />
    )
  }
  return (
    <Form
      title="Edit person"
      description={name}
      action="Done"
      onCancel={onClose}
      onSubmit={() => {
        edit(`Edit ${name}`, (e) => e.updatePerson(id, draft))
        onDone()
      }}
      extra={
        tree.people.size > 1 && (
          <Button
            type="button"
            variant="ghost"
            className="text-destructive"
            onClick={() => setDeleting(true)}
          >
            <Trash2Icon /> Delete person
          </Button>
        )
      }
    >
      <PersonFields
        draft={draft}
        onChange={(d) => {
          setDraft(d)
          onChanged()
        }}
        full
        husbandsName={person.name.inferred ? person.name.surname : undefined}
        hasHusband={person.spouseFamilyIds.some(
          (f) => spouseIn(tree, tree.families.get(f)!, person)?.sex === 'M',
        )}
      />
    </Form>
  )
}

const TITLES: Record<Relation, string> = {
  father: 'Add a father',
  mother: 'Add a mother',
  partner: 'Add a partner',
  child: 'Add a child',
  sibling: 'Add a brother or sister',
}
const NEW_FAMILY = 'new'

function AddRelative({
  tree,
  index,
  describe,
  request: { relation, id, familyId },
  onClose,
  onDone,
  onChanged,
  onAdded,
}: Shared & {
  index: PeopleIndex
  onAdded(personId: string): void
  describe(p: Person): string | undefined
  request: Extract<EditRequest, { type: 'relative' }>
}) {
  const { edit } = useTree()
  const person = tree.people.get(id)!
  const parents = parentFamily(tree, person)
  const [existing, setExisting] = useState(false)
  const [other, setOther] = useState<Person>()
  const [draft, setDraft] = useState<PersonDraft>(() => {
    const father = parents?.husbandId ? tree.people.get(parents.husbandId) : undefined
    const spouses = person.spouseFamilyIds.map((f) => spouseIn(tree, tree.families.get(f)!, person))
    // Only a suggestion, in a field that is in plain sight.
    const bornAs = (p: Person) => birthSurnameOf(p) ?? p.name.surname
    const surname =
      relation === 'father'
        ? bornAs(person)
        : relation === 'sibling'
          ? bornAs(father ?? person)
          : relation === 'child'
            ? (person.sex === 'M' ? person : (spouses.find((s) => s?.sex === 'M') ?? person)).name.surname
            : ''
    return { ...blankPerson(), surname, sex: relation === 'father' ? 'M' : relation === 'mother' ? 'F' : 'U' }
  })

  // Which family the new person joins, when there is more than one answer.
  const choices = useMemo(() => {
    const families = person.spouseFamilyIds.map((f) => tree.families.get(f)!)
    if (relation === 'child' && families.length) {
      const list = families.map((f) => ({
        value: f.id,
        label: spouseIn(tree, f, person)?.name.full ?? 'Not recorded',
      }))
      return families.every((f) => spouseIn(tree, f, person))
        ? [...list, { value: NEW_FAMILY, label: 'Not recorded' }]
        : list
    }
    if (relation === 'partner') {
      const alone = families.filter((f) => f.childIds.length && !spouseIn(tree, f, person))
      if (alone.length) {
        return [
          { value: NEW_FAMILY, label: 'None of the recorded children' },
          ...alone.map((f) => ({
            value: f.id,
            label: f.childIds.map((c) => tree.people.get(c)!.name.given || 'Unknown').join(', '),
          })),
        ]
      }
    }
    return []
  }, [tree, person, relation])
  const [choice, setChoice] = useState(familyId ?? choices[0]?.value ?? NEW_FAMILY)

  const problem = existing && other ? cannotRelate(tree, relation, id, other.id) : undefined

  return (
    <Form
      title={TITLES[relation]}
      description={
        relation === 'child' || relation === 'partner' ? `For ${person.name.full}` : `Of ${person.name.full}`
      }
      action="Add to tree"
      disabled={existing && (!other || !!problem)}
      onCancel={onClose}
      onSubmit={() => {
        const name = existing
          ? other!.name.full
          : [draft.given, draft.surname].filter(Boolean).join(' ').trim() || 'a person'
        let newId = ''
        edit(`Add ${name}`, (e, now) => {
          const target = existing
            ? { id: other!.id, sex: other!.sex, born: other!.birth?.date?.from }
            : {
                id: e.addPerson(draft),
                sex: draft.sex,
                born: draft.birth.date ? parseDate(readDateInput(draft.birth.date).gedcom).from : undefined,
              }
          newId = target.id
          relate(e, now, relation, id, target, parents?.id, choice === NEW_FAMILY ? undefined : choice)
        })
        onAdded(newId)
        onDone()
      }}
    >
      <Switch
        label="Who to add"
        options={['New person', 'Already in the tree']}
        second={existing}
        onChange={setExisting}
      />
      {choices.length > 1 && (
        <Field label={relation === 'child' ? 'Other parent' : 'Also a parent of'}>
          {(field) => (
            <Select {...field} value={choice} onChange={(e) => setChoice(e.target.value)}>
              {choices.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </Select>
          )}
        </Field>
      )}
      {!existing ? (
        <PersonFields
          draft={draft}
          onChange={(d) => {
            setDraft(d)
            onChanged()
          }}
          hasHusband={
            (relation === 'partner' && person.sex === 'M') || (relation === 'mother' && !!parents?.husbandId)
          }
        />
      ) : other ? (
        <div>
          <div className="flex items-center gap-3 rounded-xl border bg-card p-3">
            <Avatar person={other} />
            <div className="min-w-0 flex-1">
              <div className="truncate font-serif text-lg leading-tight">
                <bdi>{other.name.full}</bdi>
              </div>
              <div className="text-xs text-muted-foreground">{lifespanOf(other) || 'No dates recorded'}</div>
            </div>
            <Button type="button" variant="outline" onClick={() => setOther(undefined)}>
              Change
            </Button>
          </div>
          {problem && <Warning>{problem}</Warning>}
        </div>
      ) : (
        <PersonPicker
          index={index}
          autoFocus
          describe={describe}
          placeholder="Search by name or year"
          onPick={setOther}
          className="h-auto border"
        />
      )}
    </Form>
  )
}

function EditFamily({ tree, text, id, onClose, onDone, onChanged }: Shared & { id: string }) {
  const { edit } = useTree()
  const f = tree.families.get(id)!
  const names = [f.husbandId, f.wifeId].flatMap((p) => (p ? tree.people.get(p)!.name.full : [])).join(' and ')
  const [events, setEvents] = useState(() => {
    const saved = new GedcomEditor(text).familyDraft(id)
    return saved.length ? saved : [emptyEvent('MARR')]
  })
  return (
    <Form
      title="Edit couple"
      description={names}
      action="Done"
      onCancel={onClose}
      onSubmit={() => {
        edit(`Edit ${names}`, (e) => e.updateFamily(id, events))
        onDone()
      }}
    >
      <Events
        events={events}
        types={FAMILY_EVENTS}
        offered={['MARR', 'ENGA', 'DIV', 'EVEN']}
        onChange={(e) => {
          setEvents(e)
          onChanged()
        }}
      />
    </Form>
  )
}

const blankCitation: CitationDraft = { page: '', text: '', quality: '' }

function AddSource({ tree, id, onClose, onDone, onChanged }: Shared & { id: string }) {
  const { edit } = useTree()
  const person = tree.people.get(id)!
  const facts = useMemo(() => factsOf(tree, person), [tree, person])
  const known = useMemo(
    () => [...tree.sources.values()].sort((a, b) => a.title.localeCompare(b.title)),
    [tree],
  )
  const [fact, setFact] = useState(0)
  const [existing, setExisting] = useState(false)
  const [sourceId, setSourceId] = useState(known[0]?.id ?? '')
  const [source, setSource] = useState<SourceDraft>({ title: '', author: '', publication: '' })
  const [citation, setCitation] = useState(blankCitation)
  const [files, setFiles] = useState<Staged[]>([])
  return (
    <Form
      title="Add a source"
      description={`For ${person.name.full}`}
      action="Add source"
      onCancel={onClose}
      onSubmit={() => {
        const title = existing ? tree.sources.get(sourceId)!.title : source.title.trim()
        edit(
          `Add source ${title}`,
          (e) => {
            const sourceRecord = existing ? sourceId : e.addSource(source)
            e.addCitation(facts[fact].at, sourceRecord, citation)
            addFiles(e, { record: 'SOUR', id: sourceRecord }, files)
          },
          blobsOf(files),
        )
        onDone()
      }}
    >
      <Field label="What does it tell about?">
        {(field) => (
          <Select {...field} value={fact} onChange={(e) => setFact(Number(e.target.value))}>
            {facts.map((f, i) => (
              <option key={i} value={i}>
                {f.label}
              </option>
            ))}
          </Select>
        )}
      </Field>
      {known.length > 0 && (
        <Switch
          label="Which source"
          options={['New source', 'Already in the tree']}
          second={existing}
          onChange={setExisting}
        />
      )}
      {existing ? (
        <Field label="Source">
          {(field) => (
            <Select {...field} value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
              {known.map((s) => (
                <option key={s.id} value={s.id}>
                  {[s.title, s.author].filter(Boolean).join(' · ')}
                </option>
              ))}
            </Select>
          )}
        </Field>
      ) : (
        <SourceFields
          draft={source}
          onChange={(d) => {
            setSource(d)
            onChanged()
          }}
        />
      )}
      <CitationFields
        draft={citation}
        onChange={(d) => {
          setCitation(d)
          onChanged()
        }}
      />
      <SourceFiles
        files={files}
        onFiles={(f) => {
          setFiles(f)
          onChanged()
        }}
      />
    </Form>
  )
}

function EditSource({
  tree,
  text,
  use: { at, index, supports },
  onClose,
  onDone,
  onChanged,
}: Shared & { use: { at: FactRef; index: number; supports: string } }) {
  const { edit } = useTree()
  const record = (at.record === 'INDI' ? tree.people : tree.families).get(at.id)!
  const cited = (at.event === undefined ? record : record.events[at.event]).citations[index]
  // Some files write the source on the spot, without a record that has an author and so on.
  const id = cited.sourceId && tree.sources.has(cited.sourceId) ? cited.sourceId : undefined
  const title = (id && tree.sources.get(id)!.title) ?? cited.title ?? 'Source missing from the file'
  const [source, setSource] = useState(() => (id ? new GedcomEditor(text).sourceDraft(id) : undefined))
  const [citation, setCitation] = useState(() => new GedcomEditor(text).citationDraft(at, index))
  const [removing, setRemoving] = useState(false)
  const [files, setFiles] = useState<Staged[]>([])
  const [removed, setRemoved] = useState<number[]>([])
  const media = id ? tree.sources.get(id)!.media : cited.media
  const owner: MediaOwner = id ? { record: 'SOUR', id } : { ...at, citation: index }
  const uses = useMemo(() => {
    const all = [...tree.people.values(), ...tree.families.values()].flatMap((r) => [
      ...r.citations,
      ...r.events.flatMap((e) => e.citations),
    ])
    return all.filter((c) => id && c.sourceId === id).length
  }, [tree, id])

  if (removing) {
    return (
      <Form
        title="Remove this source?"
        description={`${title} will no longer be listed as a source for: ${supports}.${
          id ? ' You can still pick it for other facts.' : ''
        }`}
        action="Remove source"
        destructive
        onCancel={() => setRemoving(false)}
        onSubmit={() => {
          edit(`Remove source ${title}`, (e) => e.removeCitation(at, index))
          onDone()
        }}
      />
    )
  }
  return (
    <Form
      title="Edit source"
      description={source ? `Source for: ${supports}` : `${title}. Source for: ${supports}`}
      action="Done"
      onCancel={onClose}
      onSubmit={() => {
        edit(
          `Edit source ${title}`,
          (e) => {
            e.updateCitation(at, index, citation)
            if (id && source) e.updateSource(id, source)
            // From the last, so that the positions of the others stay right
            for (const link of removed.toSorted((a, b) => b - a)) e.removeMedia(owner, link)
            addFiles(e, owner, files)
          },
          blobsOf(files),
        )
        onDone()
      }}
      extra={
        <Button type="button" variant="ghost" className="text-destructive" onClick={() => setRemoving(true)}>
          <Trash2Icon /> Remove source
        </Button>
      }
    >
      {source && (
        <div>
          <SourceFields
            draft={source}
            onChange={(d) => {
              setSource(d)
              onChanged()
            }}
          />
          {uses > 1 && (
            <p className="mt-2 text-xs text-muted-foreground">
              This source is used {uses} times. Changes to these three fields show in all of them.
            </p>
          )}
        </div>
      )}
      <CitationFields
        draft={citation}
        onChange={(d) => {
          setCitation(d)
          onChanged()
        }}
      />
      <SourceFiles
        media={media}
        removed={removed}
        files={files}
        onFiles={(f) => {
          setFiles(f)
          onChanged()
        }}
        onRemoved={(links) => {
          setRemoved(links)
          onChanged()
        }}
      />
    </Form>
  )
}

type Staged = Awaited<ReturnType<typeof stage>>[number]

const blobsOf = (files: Staged[]) => new Map(files.map((f) => [f.path, f.blob]))
const addFiles = (e: GedcomEditor, owner: MediaOwner, files: Staged[]) =>
  files.forEach((f) => e.addMedia(owner, f.path, f.title))

/** Documents of a source, such as a scan or a photo of the record. Changes apply with the form. */
function SourceFiles({
  media = [],
  removed = [],
  files,
  onFiles,
  onRemoved,
}: {
  media?: Media[]
  /** Positions of files to take away */
  removed?: number[]
  files: Staged[]
  onFiles(files: Staged[]): void
  onRemoved?(links: number[]): void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [failed, setFailed] = useState(false)
  return (
    <div>
      <p className="mb-1 text-xs text-muted-foreground">Files of this source</p>
      <ul className="space-y-1">
        {media.map((m, i) => {
          const gone = removed.includes(m.link)
          return (
            <li key={i} className="flex items-center gap-1">
              <div className={cn('min-w-0 flex-1', gone && 'line-through opacity-50')}>
                <MediaButton media={m} />
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={gone ? 'Keep this file' : 'Remove this file'}
                title={gone ? 'Keep this file' : 'Remove this file'}
                onClick={() => onRemoved?.(gone ? removed.filter((l) => l !== m.link) : [...removed, m.link])}
              >
                {gone ? <Undo2Icon /> : <Trash2Icon />}
              </Button>
            </li>
          )
        })}
        {files.map((f) => (
          <li key={f.path} className="flex items-center gap-1">
            <span className="min-w-0 flex-1 truncate rounded-lg bg-secondary px-2.5 py-1.5" dir="auto">
              {f.name}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Remove this file"
              title="Remove this file"
              onClick={() => onFiles(files.filter((x) => x !== f))}
            >
              <Trash2Icon />
            </Button>
          </li>
        ))}
      </ul>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          setFailed(false)
          stage(e.target.files ?? []).then(
            (added) => onFiles([...files, ...added]),
            () => setFailed(true),
          )
          e.target.value = ''
        }}
      />
      <Button type="button" variant="ghost" onClick={() => input.current?.click()}>
        <PaperclipIcon /> Attach a file
      </Button>
      {failed && <Warning>This file could not be read.</Warning>}
    </div>
  )
}

/** Everything about a person that a source can back up */
function factsOf(tree: FamilyTree, person: Person): { label: string; at: FactRef }[] {
  const events = (record: FactRef['record'], r: Person | Family, suffix = '') =>
    r.events.flatMap((e, event) => {
      // Contact details that some sites write as an empty residence
      if (e.type === 'RESI' && !e.date && !e.place && !e.detail) return []
      const what = [e.label + suffix, e.date?.text ?? e.detail ?? e.place].filter(Boolean).join(' · ')
      return { label: what.length > 80 ? `${what.slice(0, 79)}…` : what, at: { record, id: r.id, event } }
    })
  return [
    { label: 'This person in general', at: { record: 'INDI', id: person.id } },
    ...events('INDI', person),
    ...person.spouseFamilyIds.flatMap((id) => {
      const f = tree.families.get(id)!
      const spouse = spouseIn(tree, f, person)
      return events('FAM', f, spouse ? ` with ${spouse.name.full}` : '')
    }),
  ]
}

function SourceFields({ draft, onChange }: { draft: SourceDraft; onChange(d: SourceDraft): void }) {
  const set = (part: Partial<SourceDraft>) => onChange({ ...draft, ...part })
  return (
    <div className="grid grid-cols-2 gap-3">
      <TextField
        label="Title"
        value={draft.title}
        onText={(title) => set({ title })}
        placeholder="Birth certificate, book, website"
        required
        // Spaces alone are not a title
        pattern=".*\S.*"
        autoFocus
        wide
      />
      <TextField label="Author" value={draft.author} onText={(author) => set({ author })} />
      <TextField
        label="Published by, or where it is kept"
        value={draft.publication}
        onText={(publication) => set({ publication })}
      />
    </div>
  )
}

function CitationFields({ draft, onChange }: { draft: CitationDraft; onChange(d: CitationDraft): void }) {
  const set = (part: Partial<CitationDraft>) => onChange({ ...draft, ...part })
  return (
    <div className="grid grid-cols-2 gap-3">
      <TextField label="Page, number or link" value={draft.page} onText={(page) => set({ page })} />
      <Field label="How reliable is it?">
        {(field) => (
          <Select
            {...field}
            value={draft.quality}
            onChange={(e) => set({ quality: e.target.value as CitationDraft['quality'] })}
          >
            <option value="">Not recorded</option>
            {[3, 2, 1, 0].map((q) => (
              <option key={q} value={q}>
                {QUALITY[q]}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field label="What it says" wide>
        {(field) => (
          <Textarea
            {...field}
            dir="auto"
            value={draft.text}
            className="max-h-60"
            onChange={(e) => set({ text: e.target.value })}
          />
        )}
      </Field>
    </div>
  )
}

function Unlink({
  tree,
  request,
  onClose,
  onDone,
}: Shared & { request: Extract<EditRequest, { type: 'unlink' }> }) {
  const { edit } = useTree()
  const { familyId, id, role } = request
  const f = tree.families.get(familyId)!
  const person = tree.people.get(id)!
  const name = person.name.full
  const others = [f.husbandId, f.wifeId]
    .filter((p) => p && p !== id)
    .map((p) => tree.people.get(p!)!.name.full)
    .join(' and ')
  return (
    <Form
      title={role === 'child' ? 'Remove the link to parents?' : 'Remove this partner?'}
      description={
        role === 'child'
          ? `${name} will no longer be a child of ${others || 'this family'}. Everyone stays in the tree.`
          : `${name} will no longer be linked to ${others || 'this family'}${
              f.childIds.length ? ', or to the children they have together' : ''
            }. Everyone stays in the tree.`
      }
      action="Remove link"
      destructive
      onCancel={onClose}
      onSubmit={() => {
        edit(`Unlink ${name}`, (e) => {
          e.completeLinks(f)
          e.leaveFamily(familyId, id, role)
        })
        onDone()
      }}
    />
  )
}

function Form({
  title,
  description,
  action,
  destructive,
  disabled,
  extra,
  children,
  onCancel,
  onSubmit,
}: {
  title: string
  description: string
  action: string
  destructive?: boolean
  disabled?: boolean
  extra?: ReactNode
  children?: ReactNode
  onCancel(): void
  onSubmit(): void
}) {
  const [error, setError] = useState<string>()
  const submit = (e: FormEvent) => {
    e.preventDefault()
    try {
      onSubmit()
    } catch (problem) {
      console.error(problem)
      setError(problem instanceof Error ? problem.message : 'This change could not be made.')
    }
  }
  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain p-5">
        <header className="pe-8">
          <DialogTitle className="font-serif text-2xl leading-tight">{title}</DialogTitle>
          <DialogDescription className="mt-1 text-pretty" dir="auto">
            {description}
          </DialogDescription>
        </header>
        {children}
        {error && <Warning>{error}</Warning>}
      </div>
      <footer className="flex flex-wrap items-center gap-2 border-t bg-muted/50 p-3">
        {extra}
        <div className="ms-auto flex gap-2">
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" variant={destructive ? 'destructive' : 'default'} disabled={disabled}>
            {action}
          </Button>
        </div>
      </footer>
    </form>
  )
}

// --- fields

function PersonFields({
  draft,
  onChange,
  full,
  husbandsName,
  hasHusband,
}: {
  draft: PersonDraft
  onChange(d: PersonDraft): void
  /** Also other events and notes */
  full?: boolean
  /** Shown as the married name for as long as the field is empty */
  husbandsName?: string
  hasHusband?: boolean
}) {
  const set = (part: Partial<PersonDraft>) => onChange({ ...draft, ...part })
  const from = (typed: string) => (typed ? parseDate(readDateInput(typed).gedcom) : undefined)
  const [birth, death] = [from(draft.birth.date), from(draft.death.date)]
  const isWife = draft.sex === 'F' && (hasHusband || !!draft.marriedName.trim())
  const backwards =
    draft.deceased && birth?.from !== undefined && death?.to !== undefined && death.to < birth.from
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <TextField
          label="First name"
          suggest="given"
          value={draft.given}
          onText={(given) => set({ given })}
          autoFocus
        />
        <TextField
          label={isWife ? 'Maiden name' : 'Last name'}
          suggest="surname"
          value={draft.surname}
          onText={(surname) => set({ surname })}
        />
        <TextField
          label="Married name"
          suggest="surname"
          value={draft.marriedName}
          onText={(marriedName) => set({ marriedName })}
          placeholder={husbandsName ? `${husbandsName} (from husband)` : 'Last name after marriage'}
        />
        <Field label="Gender">
          {(field) => (
            <Select
              {...field}
              value={draft.sex}
              onChange={(e) => set({ sex: e.target.value as PersonDraft['sex'] })}
            >
              <option value="U">Not recorded</option>
              <option value="F">Female</option>
              <option value="M">Male</option>
            </Select>
          )}
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <DateField
          label="Born"
          value={draft.birth.date}
          onText={(date) => set({ birth: { ...draft.birth, date } })}
        />
        <TextField
          label="Birthplace"
          suggest="place"
          value={draft.birth.place}
          onText={(place) => set({ birth: { ...draft.birth, place } })}
        />
      </div>
      <div>
        <label className="flex w-fit items-center gap-2 font-medium">
          <input
            type="checkbox"
            checked={draft.deceased}
            onChange={(e) => set({ deceased: e.target.checked })}
            className="size-4 accent-foreground"
          />
          Deceased
        </label>
        {draft.deceased && (
          <div className="mt-3 grid grid-cols-2 gap-3">
            <DateField
              label="Died"
              value={draft.death.date}
              onText={(date) => set({ death: { ...draft.death, date } })}
            />
            <TextField
              label="Place of death"
              suggest="place"
              value={draft.death.place}
              onText={(place) => set({ death: { ...draft.death, place } })}
            />
          </div>
        )}
        {backwards && <Warning>The date of death is before the date of birth.</Warning>}
      </div>
      {full && (
        <>
          <section>
            <h3 className="mb-2 font-serif text-lg">Other events and facts</h3>
            <Events
              events={draft.events}
              types={PERSON_EVENTS}
              offered={[
                'OCCU',
                'EDUC',
                'RESI',
                'IMMI',
                'EMIG',
                'GRAD',
                'BARM',
                'BASM',
                'RELI',
                'BURI',
                'EVEN',
              ]}
              onChange={(events) => set({ events })}
            />
          </section>
          <section>
            <h3 className="mb-2 font-serif text-lg">Notes</h3>
            <div className="space-y-2">
              {draft.notes.map((n, i) => (
                <Textarea
                  key={n.index ?? `new${i}`}
                  dir="auto"
                  aria-label={`Note ${i + 1}`}
                  value={n.text}
                  className="max-h-60"
                  onChange={(e) =>
                    set({ notes: draft.notes.map((x) => (x === n ? { ...n, text: e.target.value } : x)) })
                  }
                />
              ))}
              <Button
                type="button"
                variant="ghost"
                onClick={() => set({ notes: [...draft.notes, { text: '' }] })}
              >
                <PlusIcon /> Add a note
              </Button>
            </div>
          </section>
        </>
      )}
    </>
  )
}

const emptyEvent = (type: string): EventDraft => ({ type, name: '', date: '', place: '', detail: '' })

function Events({
  events,
  types,
  offered,
  onChange,
}: {
  events: EventDraft[]
  types: Record<string, string>
  offered: string[]
  onChange(e: EventDraft[]): void
}) {
  const label = (type: string) => (isCustom(type) ? 'Something else' : types[type])
  return (
    <div className="space-y-3">
      {events.map((e, i) => {
        const set = (part: Partial<EventDraft>) =>
          onChange(events.map((x) => (x === e ? { ...e, ...part } : x)))
        return (
          <fieldset key={e.index ?? `new${i}`} className="relative rounded-xl border p-3">
            <legend className="sr-only">{e.name || label(e.type)}</legend>
            <div className="mb-3 flex items-center gap-2">
              {e.index === undefined ? (
                <Select
                  aria-label="Kind of event"
                  value={e.type}
                  onChange={(x) => set({ type: x.target.value })}
                  className="w-auto flex-1"
                >
                  {offered.map((t) => (
                    <option key={t} value={t}>
                      {label(t)}
                    </option>
                  ))}
                </Select>
              ) : (
                <span className="flex-1 font-medium">{e.name || types[e.type]}</span>
              )}
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`Remove ${e.name || label(e.type)}`}
                title="Remove"
                onClick={() => onChange(events.filter((x) => x !== e))}
              >
                <Trash2Icon />
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              {isCustom(e.type) && (
                <TextField label="What happened" value={e.name} onText={(name) => set({ name })} wide />
              )}
              {hasDetail(e) && (
                <TextField label="Details" value={e.detail} onText={(detail) => set({ detail })} wide />
              )}
              <DateField label="Date" value={e.date} onText={(date) => set({ date })} />
              <TextField label="Place" suggest="place" value={e.place} onText={(place) => set({ place })} />
            </div>
          </fieldset>
        )
      })}
      <Button type="button" variant="ghost" onClick={() => onChange([...events, emptyEvent(offered[0])])}>
        <PlusIcon /> Add an event
      </Button>
    </div>
  )
}

function Field({
  label,
  hint,
  wide,
  children,
}: {
  label: string
  hint?: string
  wide?: boolean
  children(field: { id: string; 'aria-describedby'?: string }): ReactNode
}) {
  const id = useId()
  return (
    <div className={cn('min-w-0', wide && 'col-span-2')}>
      <label htmlFor={id} className="mb-1 block text-xs text-muted-foreground">
        {label}
      </label>
      {children({ id, 'aria-describedby': hint ? `${id}-hint` : undefined })}
      {hint && (
        <p id={`${id}-hint`} className="mt-1 text-xs text-muted-foreground text-pretty">
          {hint}
        </p>
      )}
    </div>
  )
}

function TextField({
  label,
  hint,
  wide,
  value,
  onText,
  suggest,
  ...props
}: {
  label: string
  hint?: string
  wide?: boolean
  value: string
  onText(s: string): void
  /** Offers what the tree already has while typing */
  suggest?: SuggestionKind
} & Omit<ComponentProps<typeof Input>, 'value' | 'onChange'>) {
  return (
    <Field label={label} hint={hint} wide={wide}>
      {(field) =>
        suggest ? (
          <SuggestInput dir="auto" {...field} {...props} kind={suggest} value={value} onText={onText} />
        ) : (
          <Input dir="auto" {...field} {...props} value={value} onChange={(e) => onText(e.target.value)} />
        )
      }
    </Field>
  )
}

/** Says how a typed date was understood, so a wrong reading is noticed before it is saved. */
function DateField({ value, ...props }: { label: string; value: string; onText(s: string): void }) {
  const d = value.trim() ? readDateInput(value) : undefined
  const hint = !d
    ? undefined
    : d.ambiguous
      ? 'Is the day or the month first? Write the month as a word, such as 4 May 1938.'
      : !d.understood
        ? 'This is not a date we recognize. It will be kept in your words.'
        : d.text.toLowerCase() !== value.trim().toLowerCase()
          ? `Shown as ${d.text}`
          : undefined
  return (
    <TextField
      {...props}
      value={value}
      hint={hint}
      placeholder="5 Jan 1938, about 1900"
      // Guessing could store a wrong date, so the form waits until it is clear.
      ref={(input: HTMLElement | null) =>
        (input as HTMLInputElement | null)?.setCustomValidity(d?.ambiguous ? hint! : '')
      }
    />
  )
}

function Switch({
  label,
  options,
  second,
  onChange,
}: {
  label: string
  options: [string, string]
  second: boolean
  onChange(second: boolean): void
}) {
  return (
    <div className="grid grid-cols-2 gap-1 rounded-full bg-muted p-1" role="group" aria-label={label}>
      {options.map((text, i) => (
        <button
          key={text}
          type="button"
          aria-pressed={second === !!i}
          onClick={() => onChange(!!i)}
          className={cn(
            'rounded-full py-1.5 font-medium',
            second === !!i ? 'bg-card shadow-sm' : 'text-muted-foreground',
          )}
        >
          {text}
        </button>
      ))}
    </div>
  )
}

const Select = ({ className, ...props }: ComponentProps<'select'>) => (
  <select
    {...props}
    className={cn(
      'h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm',
      className,
    )}
  />
)

const Warning = ({ children }: { children: ReactNode }) => (
  <p role="alert" className="mt-2 flex items-start gap-2 text-destructive">
    <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
    <span dir="auto">{children}</span>
  </p>
)
