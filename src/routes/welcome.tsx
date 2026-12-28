import { Link, useNavigate } from '@tanstack/react-router'
import { ArrowRightIcon, FolderOpenIcon } from 'lucide-react'
import { type DragEvent, useMemo, useRef, useState } from 'react'
import { CopyPrompt } from '@/components/copy-prompt'
import { ImportReport } from '@/components/import-report'
import { LibraryContext } from '@/components/media'
import { OnlineFiles } from '@/components/online-files'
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
import { RESEARCH_PROMPT } from '@/data/prompts'
import type { SavedTree } from '@/data/storage'
import { useTree } from '@/data/tree-context'
import { decodeGedcom } from '@/gedcom/decode'
import { GedcomError, parseGedcom } from '@/gedcom/parse'
import { cn } from '@/lib/utils'
import { detach, type Entry, libraryOf, onlyMedia, type StoredFiles } from '@/media/library'
import { type Found, openFiles, openFolder, openZip, pathsOf, readDropped } from '@/media/open'
import { suggestCenter } from '@/model/family'
import { PeopleIndex } from '@/model/search'
import type { FamilyTree } from '@/model/types'

interface Pending {
  tree: FamilyTree
  saved: SavedTree
  files: { entries: Entry[]; stored: StoredFiles }
}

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
              const again = { changed: 'new', place: 'folder' } as const
              let result = await save().catch(() => undefined)
              // A file changed elsewhere is not replaced, so this version becomes a new one.
              if (result?.status === 'changed' || result?.status === 'place')
                result = await save(again[result.status]).catch(() => undefined)
              if (!result || !['saved', 'downloaded', 'copied'].includes(result.status)) return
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
  const folderInput = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  /** The GEDCOM files of a folder that has several */
  const [choices, setChoices] = useState<Found[]>()

  const attempt = async (work: () => Promise<void>) => {
    setError(undefined)
    setChoices(undefined)
    setBusy(true)
    try {
      await work()
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) {
        console.error(e)
        setError(
          e instanceof GedcomError ? e.message : 'This could not be read. Try again, or export it again.',
        )
      }
    }
    setBusy(false)
  }

  const read = async (found: Found, partial = false) => {
    // Let the "Reading" state appear before the parser takes over the page.
    await new Promise((r) => setTimeout(r, 30))
    const file = await found.read()
    const { text, encoding, guessed } = decodeGedcom(await file.arrayBuffer())
    const tree = parseGedcom(text, encoding, guessed)
    const stored = partial ? onlyMedia(found.stored, tree.report.media) : found.stored
    if (partial) {
      for (const [path, { blob }] of stored) {
        const copy = await detach(blob).catch(() => undefined)
        // One damaged photo must not keep the tree closed. The report counts it as not found.
        if (copy) stored.set(path, { blob: copy })
        else stored.delete(path)
      }
    }
    onRead({
      tree,
      saved: {
        text,
        encoding,
        fileName: found.name,
        centerId: suggestCenter(tree),
        file: found.handle,
        folder: found.folder,
        fileTime: found.handle && file.lastModified,
      },
      files: { entries: found.entries, stored },
    })
  }
  const choose = (all: Found[], partial = false) => {
    if (all.length === 1) return read(all[0], partial)
    setChoices(all.map((f) => (partial ? { ...f, partial } : f)))
    return Promise.resolve()
  }

  const readFile = (file: File | undefined) => {
    if (!file) return
    return attempt(async () => {
      const start = new Uint8Array(await file.slice(0, 2).arrayBuffer())
      if (start[0] === 0x50 && start[1] === 0x4b)
        return choose(openZip(new Uint8Array(await file.arrayBuffer())))
      return read({ name: file.name, entries: [], stored: new Map(), read: () => Promise.resolve(file) })
    })
  }

  const chooseFolder = () => {
    if (!window.showDirectoryPicker) return folderInput.current?.click()
    void attempt(async () =>
      choose(await openFolder(await window.showDirectoryPicker!({ id: 'kinos', mode: 'read' }))),
    )
  }

  const center = open?.tree.people.get(open.saved.centerId)

  const drop = (e: DragEvent) => {
    e.preventDefault()
    setDragging(false)
    // Both must be asked for before the event ends.
    const item = e.dataTransfer.items[0]
    const [file, entry] = [e.dataTransfer.files[0], item?.webkitGetAsEntry?.()]
    if (!entry?.isDirectory) return void readFile(file)
    const handle = item.getAsFileSystemHandle?.()
    void attempt(async () => {
      const folder = await handle
      if (folder) return choose(await openFolder(folder as FileSystemDirectoryHandle))
      return choose(openFiles(await readDropped(entry as FileSystemDirectoryEntry)), true)
    })
  }

  return (
    <>
      <h1 className="text-center font-serif text-4xl leading-tight text-balance sm:text-5xl">
        Your family, all in one view
      </h1>
      <p className="mx-auto mt-3 max-w-lg text-center text-muted-foreground text-pretty">
        Open the folder of your family research: a GEDCOM file with its photos and documents. Everything is
        read in this browser and never uploaded.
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
        <FolderOpenIcon className="size-7 text-muted-foreground" strokeWidth={1.5} aria-hidden />
        <input
          ref={input}
          type="file"
          accept=".ged,.gedcom,.zip,.gdz"
          hidden
          onChange={(e) => {
            void readFile(e.target.files?.[0])
            e.target.value = ''
          }}
        />
        <input
          ref={folderInput}
          type="file"
          webkitdirectory=""
          hidden
          onChange={(e) => {
            const files = pathsOf(e.target.files ?? [])
            e.target.value = ''
            if (files.size) void attempt(async () => choose(openFiles(files), true))
          }}
        />
        <Button size="lg" className="rounded-full px-5" disabled={busy} onClick={chooseFolder}>
          {busy ? 'Reading your tree…' : 'Open a folder'}
        </Button>
        <p className="text-center text-sm text-muted-foreground">
          or drop it here, or{' '}
          <button
            type="button"
            disabled={busy}
            className="font-medium text-foreground underline underline-offset-4"
            onClick={() => input.current?.click()}
          >
            open a .ged or .zip file
          </button>
        </p>
        {choices && (
          <div className="w-full max-w-sm">
            <p className="mb-2 text-center text-sm">This folder has several trees. Which one?</p>
            <ul className="space-y-1">
              {choices.map((f) => (
                <li key={f.name}>
                  <Button
                    variant="secondary"
                    className="w-full"
                    onClick={() => void attempt(() => read(f, f.partial))}
                  >
                    <bdi className="truncate">{f.name}</bdi>
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {error && (
          <p role="alert" className="max-w-sm text-center text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
      <p className="mt-6 text-center text-sm text-muted-foreground text-pretty max-w-sm mx-auto">
        No tree yet? Ask your AI agent to research your family and build this folder.{' '}
        <CopyPrompt text={RESEARCH_PROMPT}>Copy a prompt</CopyPrompt>.
      </p>
    </>
  )
}

function Review({ pending, onBack }: { pending: Pending; onBack(): void }) {
  const { openTree } = useTree()
  const { replace, dialog } = useReplace()
  const navigate = useNavigate()
  const { tree, saved, files } = pending
  const library = useMemo(() => libraryOf(files.entries, files.stored), [files])
  const [centerId, setCenterId] = useState(saved.centerId)
  const [choosing, setChoosing] = useState(false)
  const index = useMemo(() => new PeopleIndex(tree), [tree])
  const center = tree.people.get(centerId)!

  return (
    <LibraryContext value={library}>
      {dialog}
      <h1 className="font-serif text-4xl leading-tight">Your tree is ready</h1>
      <p className="mt-1 mb-8 truncate text-muted-foreground">{saved.fileName}</p>
      <ImportReport report={tree.report} />
      <OnlineFiles tree={tree} fileName={saved.fileName} className="mt-6 rounded-xl border bg-card p-4" />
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
          Choose another tree
        </Button>
        <Button
          size="lg"
          className="rounded-full px-5"
          onClick={() =>
            replace(() => {
              openTree(tree, { ...saved, centerId }, files)
              void navigate({ to: '/tree' })
            })
          }
        >
          Open the tree
        </Button>
      </div>
    </LibraryContext>
  )
}
