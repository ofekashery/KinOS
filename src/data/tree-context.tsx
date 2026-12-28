import { createContext, type ReactNode, use, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { LibraryContext } from '@/components/media'
import { decodeGedcom } from '@/gedcom/decode'
import { GedcomEditor } from '@/gedcom/edit'
import { parseGedcom } from '@/gedcom/parse'
import { type Entry, Library, libraryOf, scanFolder, type StoredFiles } from '@/media/library'
import { suggestCenter } from '@/model/family'
import { PeopleIndex } from '@/model/search'
import type { FamilyTree } from '@/model/types'
import { allows, type SaveAs, type SaveResult, saveToFile } from './file'
import {
  clearTree,
  ConflictError,
  type FileChanges,
  loadFiles,
  loadTree,
  type SavedTree,
  saveTree,
} from './storage'

export interface OpenTree {
  tree: FamilyTree
  index: PeopleIndex
  saved: SavedTree
}

/** One edit that can be taken back: its name, and the tree on the other side of it */
interface Step {
  label: string
  text: string
  centerId: string
  dirty?: boolean
}

interface TreeState {
  loading: boolean
  open?: OpenTree
  /**
   * 'failed': the browser refused to store the tree; it will be gone after a reload.
   * 'conflict': another tab changed the tree, so this tab stopped storing its own copy.
   */
  storage: 'ok' | 'failed' | 'conflict'
  /** Photos and documents of the open tree */
  library: Library
  /** The browser wants to be asked again before it lets this page read the folder */
  locked: boolean
  /** Someone else, such as an AI agent, saved the file after this app read it */
  fileChanged: boolean
  openTree(tree: FamilyTree, saved: SavedTree, files?: { entries: Entry[]; stored: StoredFiles }): void
  /**
   * Reads the file and its folder again. 'conflict': both the file and the tree here have changes,
   * so the tree stayed as it is. With `discard` the file wins; undo brings the edits back.
   */
  reload(discard?: boolean): Promise<'reloaded' | 'same' | 'conflict' | 'cancelled'>
  setHome(personId: string): void
  close(): Promise<void>
  /** Applies one change to the file's text. Throws, and changes nothing, when it cannot be done. */
  edit(
    label: string,
    change: (editor: GedcomEditor, tree: FamilyTree) => void,
    added?: Map<string, Blob>,
  ): void
  /** Names of the edits that can be undone and redone */
  undoLabel?: string
  redoLabel?: string
  undo(): void
  redo(): void
  save(as?: SaveAs): Promise<SaveResult>
}

const Context = createContext<TreeState | undefined>(undefined)

/** Every step keeps the whole text, so very large trees remember fewer of them. */
const HISTORY_CHARS = 60_000_000
const MAX_STEPS = 100

const read = (saved: SavedTree): OpenTree => {
  const tree = parseGedcom(saved.text, saved.encoding)
  // Undoing or deleting can remove the person at the center.
  const centerId = tree.people.has(saved.centerId) ? saved.centerId : suggestCenter(tree)
  return { tree, index: new PeopleIndex(tree), saved: { ...saved, centerId } }
}

export function TreeProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true)
  const [open, setOpen] = useState<OpenTree>()
  const [storage, setStorage] = useState<TreeState['storage']>('ok')
  const [past, setPast] = useState<Step[]>([])
  const [future, setFuture] = useState<Step[]>([])
  /** The newest tree, also for work that continues after waiting */
  const latest = useRef<OpenTree>(undefined)
  /** Writes happen one after the other, each checking the revision the one before it left */
  const writing = useRef(Promise.resolve())
  const revision = useRef<string>(undefined)
  /** Changes when another tree is opened */
  const session = useRef(0)

  const [library, setLibrary] = useState(() => new Library())
  const [locked, setLocked] = useState(false)
  const [fileChanged, setFileChanged] = useState(false)
  const files = useRef<{ entries: Entry[]; stored: StoredFiles }>({ entries: [], stored: new Map() })
  const saving = useRef(false)

  const showFiles = useCallback((entries: Entry[], stored: StoredFiles) => {
    files.current = { entries, stored }
    setLibrary(libraryOf(entries, stored))
  }, [])

  const show = useCallback((next: OpenTree | undefined) => {
    latest.current = next
    setOpen(next)
  }, [])

  useEffect(() => {
    loadTree()
      .then(async (saved) => {
        if (!saved) return
        const tree = read(saved)
        const stored = await loadFiles()
        const allowed = !saved.folder || (await allows(saved.folder, 'read'))
        // The tree opens also when its folder was moved or deleted.
        const entries =
          saved.folder && allowed
            ? await scanFolder(saved.folder).catch((e) => {
                console.warn('Could not read the folder', e)
                return []
              })
            : []
        revision.current = saved.revision
        setLocked(!allowed)
        showFiles(entries, stored)
        show(tree)
      })
      .catch((e) => console.warn('Could not reopen the saved tree', e))
      .finally(() => setLoading(false))
  }, [show, showFiles])

  const persist = useCallback((saved: SavedTree, changes?: FileChanges) => {
    writing.current = writing.current.then(async () => {
      const next = crypto.randomUUID()
      try {
        await saveTree({ ...saved, revision: next }, changes?.replace ? undefined : revision.current, changes)
        revision.current = next
        setStorage('ok')
      } catch (e) {
        setStorage(e instanceof ConflictError ? 'conflict' : 'failed')
      }
    })
  }, [])

  const value = useMemo<TreeState>(() => {
    const step = (label: string, { text, centerId, dirty }: SavedTree): Step => ({
      label,
      text,
      centerId,
      dirty,
    })
    const move = (from: Step[], setFrom: typeof setPast, setTo: typeof setPast) => {
      const target = from.at(-1)
      const now = latest.current
      if (!target || !now) return
      const { text, dirty } = target
      let next = read({ ...now.saved, text, dirty })
      // The center changes only if this step is what brings that person back.
      if (next.saved.centerId !== now.saved.centerId || !now.tree.people.has(target.centerId))
        next = read({ ...next.saved, centerId: target.centerId })
      setFrom(from.slice(0, -1))
      setTo((steps) => [...steps, step(target.label, now.saved)])
      show(next)
      persist(next.saved)
    }
    return {
      loading,
      open,
      storage,
      library,
      locked,
      fileChanged,
      openTree(tree, saved, { entries, stored } = { entries: [], stored: new Map() }) {
        session.current++
        setLocked(false)
        setFileChanged(false)
        showFiles(entries, stored)
        show({ tree, index: new PeopleIndex(tree), saved })
        setPast([])
        setFuture([])
        persist(saved, { replace: true, put: stored })
      },
      setHome(centerId) {
        const now = latest.current
        if (!now) return
        const saved = { ...now.saved, centerId }
        show({ ...now, saved })
        persist(saved)
      },
      async close() {
        await writing.current
        await clearTree()
        revision.current = undefined
        session.current++
        setPast([])
        setFuture([])
        setLocked(false)
        setFileChanged(false)
        showFiles([], new Map())
        show(undefined)
      },
      async reload(discard = false) {
        const { file, folder } = latest.current!.saved
        const started = session.current
        if (!file || !(await allows(folder ?? file, 'read', true))) return 'cancelled'
        const entries = folder ? await scanFolder(folder) : []
        const onDisk = await file.getFile()
        const { text, encoding } = decodeGedcom(await onDisk.arrayBuffer())
        const now = latest.current
        if (!now || session.current !== started) return 'cancelled'
        const changed = onDisk.lastModified !== now.saved.fileTime
        const saved = { ...now.saved, text, encoding, dirty: false, fileTime: onDisk.lastModified }
        const conflict = changed && !!now.saved.dirty && !discard
        // Throws when the file is broken, before anything here has changed.
        const next = changed ? read(saved) : now
        setLocked(false)
        setFileChanged(conflict)
        showFiles(entries, files.current.stored)
        if (conflict) return 'conflict'
        if (!changed) return 'same'
        const mark = (s: Step) => ({ ...s, dirty: s.text !== text })
        setPast((steps) => [...steps, step('Reload from folder', now.saved)].map(mark).slice(-MAX_STEPS))
        setFuture([])
        show(next)
        persist(next.saved)
        return 'reloaded'
      },
      edit(label, change, added) {
        const now = latest.current
        if (!now) return
        const editor = new GedcomEditor(now.saved.text)
        change(editor, now.tree)
        const text = editor.toString()
        if (text === now.saved.text) return
        const next = read({ ...now.saved, text, dirty: true })
        const keep = Math.max(1, Math.min(MAX_STEPS, Math.floor(HISTORY_CHARS / text.length)))
        setPast((steps) => [...steps, step(label, now.saved)].slice(-keep))
        setFuture([])
        const put: StoredFiles = new Map(
          [...(added ?? [])].map(([path, blob]) => [path, { blob, added: true }]),
        )
        if (put.size) showFiles(files.current.entries, new Map([...files.current.stored, ...put]))
        show(next)
        persist(next.saved, { put })
        // Ask the browser not to clear this site's data when the disk fills up.
        void navigator.storage?.persist?.()
      },
      undoLabel: past.at(-1)?.label,
      redoLabel: future.at(-1)?.label,
      undo: () => move(past, setPast, setFuture),
      redo: () => move(future, setFuture, setPast),
      async save(as = 'same') {
        const { saved: before, tree } = latest.current!
        const started = session.current
        const { stored } = files.current
        saving.current = true
        const result = await saveToFile(before, as, {
          library: libraryOf(files.current.entries, stored),
          stored,
          named: tree.report.media,
        }).finally(() => (saving.current = false))
        if (session.current !== started || (result.status !== 'saved' && result.status !== 'downloaded'))
          return result
        // A ZIP file is an extra copy when the tree already has a file of its own.
        if (result.status === 'downloaded' && before.file) return result
        const isZip = result.fileName.endsWith('.zip')
        const {
          file,
          folder,
          fileTime,
          written: drop,
        } = result.status === 'saved' ? result : { ...before, written: [] as string[] }
        const entries = folder && (await scanFolder(folder))
        const now = latest.current
        if (!now || session.current !== started) return result
        if (entries) {
          setLocked(false)
          setFileChanged(false)
          showFiles(entries, new Map([...files.current.stored].filter(([path]) => !drop.includes(path))))
        }
        const place = { file, folder, fileTime, fileName: isZip ? before.fileName : result.fileName }
        const saved = { ...now.saved, ...place, dirty: now.saved.text !== before.text }
        // The file now holds this version, so every other version differs from it.
        const mark = (steps: Step[]) => steps.map((s) => ({ ...s, dirty: s.text !== before.text }))
        setPast(mark)
        setFuture(mark)
        show({ ...now, saved })
        persist(saved, { drop })
        return result
      },
    }
  }, [loading, open, storage, library, locked, fileChanged, past, future, show, showFiles, persist])

  // An agent may work on the same folder, so look at the file whenever the user comes back here.
  useEffect(() => {
    const check = async () => {
      const file = latest.current?.saved.file
      if (document.hidden || saving.current || !file || !(await allows(file, 'read'))) return
      const { lastModified } = await file.getFile()
      const saved = latest.current?.saved
      if (!saving.current && saved?.file === file) setFileChanged(lastModified !== saved.fileTime)
    }
    // A file that was moved or deleted is found out when saving.
    const look = () => void check().catch(() => undefined)
    addEventListener('focus', look)
    document.addEventListener('visibilitychange', look)
    if (!loading) look()
    return () => {
      removeEventListener('focus', look)
      document.removeEventListener('visibilitychange', look)
    }
  }, [loading])

  // Edits live in the browser's storage. Only warn about leaving when that did not work.
  const atRisk = storage !== 'ok' && !!open?.saved.dirty
  useEffect(() => {
    if (!atRisk) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    addEventListener('beforeunload', warn)
    return () => removeEventListener('beforeunload', warn)
  }, [atRisk])

  return (
    <Context value={value}>
      <LibraryContext value={library}>{children}</LibraryContext>
    </Context>
  )
}

export function useTree(): TreeState {
  const v = use(Context)
  if (!v) throw new Error('useTree needs TreeProvider')
  return v
}
