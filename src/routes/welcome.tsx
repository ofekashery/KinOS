import { Link, useNavigate } from '@tanstack/react-router'
import { ArrowRightIcon, FileUpIcon } from 'lucide-react'
import { type DragEvent, useEffect, useMemo, useRef, useState } from 'react'
import { ImportReport } from '@/components/import-report'
import { Avatar, lifespanOf, PersonPicker } from '@/components/person-picker'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useTree } from '@/data/tree-context'
import { decodeGedcom } from '@/gedcom/decode'
import { GedcomError, parseGedcom } from '@/gedcom/parse'
import { cn } from '@/lib/utils'
import { suggestCenter } from '@/model/family'
import { PeopleIndex } from '@/model/search'
import type { FamilyTree } from '@/model/types'

interface Pending {
  tree: FamilyTree
  text: string
  encoding: string
  fileName: string
  suggested: string
}

/** For people without a file: what to ask an AI agent for */
const AGENT_PROMPT = `Help me research my family tree and create a GEDCOM file.

1. First ask me what I already know: names, dates, places, and any documents or family stories.
2. Then research earlier generations in the records and sources you can reach. Ask me when you are not sure that a record is about the right person.
3. Never invent people, dates or places. Leave out what you cannot find, and mark uncertain dates as approximate (ABT).
4. Add a source to each fact you find, and a note where sources disagree.
5. Give me the result as one GEDCOM 5.5.1 file, encoded in UTF-8, with the extension .ged. Link parents, partners and children through family records (FAM).`

/** Opening a tree replaces the one in this browser, so ask first when it has edits that are in no file. */
function useReplace() {
  const { open, save } = useTree()
  const [waiting, setWaiting] = useState<() => void>()
  const replace = (work: () => void) => (open?.saved.dirty ? setWaiting(() => work) : work())
  const dialog = (
    <Dialog open={!!waiting} onOpenChange={(o) => !o && setWaiting(undefined)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="font-serif text-2xl">Save your changes first?</DialogTitle>
          <DialogDescription>
            {open?.saved.fileName} has changes that are not in a file yet. Opening another tree replaces it.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            variant="destructive"
            onClick={() => {
              setWaiting(undefined)
              waiting?.()
            }}
          >
            Discard changes
          </Button>
          <Button
            onClick={async () => {
              const result = await save().catch(() => undefined)
              // A file changed elsewhere is not replaced, so offer a new one.
              const done = result?.status === 'changed' ? await save(true).catch(() => undefined) : result
              if (done?.status !== 'saved' && done?.status !== 'downloaded') return
              setWaiting(undefined)
              waiting?.()
            }}
          >
            Save to file
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
  return { replace, dialog }
}

export function WelcomePage() {
  const [pending, setPending] = useState<Pending>()
  return (
    <main className="flex h-full flex-col overflow-y-auto">
      <header className="shrink-0 px-6 pt-5">
        <img src="/logo.svg" alt="KinOS" className="h-6 w-auto" />
      </header>
      <div className="mx-auto flex w-full max-w-xl flex-1 shrink-0 flex-col justify-center px-6 pt-4 pb-8">
        {pending ? (
          <Review pending={pending} onBack={() => setPending(undefined)} />
        ) : (
          <Start onRead={setPending} />
        )}
      </div>
    </main>
  )
}

function Start({ onRead }: { onRead(p: Pending): void }) {
  const { open } = useTree()
  const input = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [copied, setCopied] = useState<string>()
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(undefined), 2500)
    return () => clearTimeout(timer)
  }, [copied])

  const read = async (file: File | undefined) => {
    if (!file) return
    setError(undefined)
    setBusy(true)
    try {
      const buffer = await file.arrayBuffer()
      const start = new Uint8Array(buffer, 0, Math.min(2, buffer.byteLength))
      if (start[0] === 0x50 && start[1] === 0x4b)
        throw new GedcomError('This is a ZIP file. Unzip it first, then choose the .ged file inside.')
      // Let the "Reading" state appear before the parser takes over the page.
      await new Promise((r) => setTimeout(r, 30))
      const { text, encoding, guessed } = decodeGedcom(buffer)
      const tree = parseGedcom(text, encoding, guessed)
      onRead({ tree, text, encoding, fileName: file.name, suggested: suggestCenter(tree) })
    } catch (e) {
      console.error(e)
      setError(e instanceof GedcomError ? e.message : 'This file could not be read. Try exporting it again.')
      setBusy(false)
    }
  }

  const center = open?.tree.people.get(open.saved.centerId)

  const drop = (e: DragEvent) => {
    e.preventDefault()
    setDragging(false)
    void read(e.dataTransfer.files[0])
  }

  return (
    <>
      <h1 className="text-center font-serif text-4xl leading-tight text-balance sm:text-5xl">
        Your family, all in one view
      </h1>
      <p className="mx-auto mt-3 max-w-lg text-center text-muted-foreground text-pretty">
        Open a GEDCOM file and explore generations of ancestors. Your file is read in this browser and never
        uploaded.
      </p>
      {open && center && (
        <Link
          to="/tree"
          className="group mt-8 flex items-center gap-3 rounded-2xl border bg-card p-3 pe-4 transition-colors hover:border-input hover:bg-muted/50"
        >
          <Avatar person={center} />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-serif text-lg leading-tight">
              Back to <bdi>{center.name.full}</bdi>
            </span>
            <span className="block truncate text-xs text-muted-foreground">
              <bdi>{open.saved.fileName}</bdi>
            </span>
          </span>
          <ArrowRightIcon
            className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
            aria-hidden
          />
        </Link>
      )}
      <div
        onDragOver={(e) => {
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false)
        }}
        onDrop={drop}
        className={cn(
          'flex flex-col items-center gap-3 rounded-3xl border border-dashed border-input bg-card px-6 py-7 transition-colors',
          open ? 'mt-3' : 'mt-8',
          dragging && 'border-foreground bg-muted',
        )}
      >
        <FileUpIcon className="size-7 text-muted-foreground" strokeWidth={1.5} aria-hidden />
        <input
          ref={input}
          type="file"
          accept=".ged,.gedcom"
          hidden
          onChange={(e) => {
            void read(e.target.files?.[0])
            e.target.value = ''
          }}
        />
        <Button
          size="lg"
          className="rounded-full px-5"
          disabled={busy}
          onClick={() => input.current?.click()}
        >
          {busy ? 'Reading your file…' : 'Choose a GEDCOM file'}
        </Button>
        <p className="text-sm text-muted-foreground">or drop a .ged file here</p>
        {error && (
          <p role="alert" className="max-w-sm text-center text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
      <p className="mt-6 text-center text-sm text-muted-foreground text-pretty max-w-sm mx-auto">
        No file yet? Ask your AI agent to research your family and create a GEDCOM file.{' '}
        <button
          type="button"
          className="font-medium text-foreground underline underline-offset-4"
          onClick={() =>
            navigator.clipboard.writeText(AGENT_PROMPT).then(
              () => setCopied('Copied'),
              () => setCopied('Could not copy'),
            )
          }
        >
          <span aria-live="polite">{copied ?? 'Copy a prompt'}</span>
        </button>
        .
      </p>
    </>
  )
}

function Review({ pending, onBack }: { pending: Pending; onBack(): void }) {
  const { openTree } = useTree()
  const { replace, dialog } = useReplace()
  const navigate = useNavigate()
  const { tree } = pending
  const [centerId, setCenterId] = useState(pending.suggested)
  const [choosing, setChoosing] = useState(false)
  const index = useMemo(() => new PeopleIndex(tree), [tree])
  const center = tree.people.get(centerId)!

  return (
    <>
      {dialog}
      <h1 className="font-serif text-4xl leading-tight">Your tree is ready</h1>
      <p className="mt-1 mb-8 truncate text-muted-foreground">{pending.fileName}</p>
      <ImportReport report={tree.report} />
      <section className="mt-8 border-t pt-6">
        <h2 className="font-serif text-2xl">Who is at the center?</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          The chart shows this person’s ancestors. You can change it later.
        </p>
        {choosing ? (
          <PersonPicker
            index={index}
            autoFocus
            placeholder="Search by name or year"
            selectedId={centerId}
            onPick={(p) => {
              setCenterId(p.id)
              setChoosing(false)
            }}
            className="mt-4 h-auto border"
          />
        ) : (
          <div className="mt-4 flex items-center gap-3 rounded-xl border bg-card p-3">
            <Avatar person={center} />
            <div className="min-w-0 flex-1">
              <div className="truncate font-serif text-lg leading-tight">
                <bdi>{center.name.full}</bdi>
              </div>
              <div className="text-xs text-muted-foreground">{lifespanOf(center) || 'No dates recorded'}</div>
            </div>
            <Button variant="outline" onClick={() => setChoosing(true)}>
              Change
            </Button>
          </div>
        )}
      </section>
      <div className="mt-8 flex justify-between">
        <Button variant="ghost" size="lg" onClick={onBack}>
          Choose another file
        </Button>
        <Button
          size="lg"
          className="rounded-full px-5"
          onClick={() =>
            replace(() => {
              openTree(tree, {
                fileName: pending.fileName,
                text: pending.text,
                encoding: pending.encoding,
                centerId,
              })
              void navigate({ to: '/tree' })
            })
          }
        >
          Open the tree
        </Button>
      </div>
    </>
  )
}
