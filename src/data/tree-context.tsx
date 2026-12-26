import { createContext, type ReactNode, use, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { GedcomEditor } from '@/gedcom/edit'
import { parseGedcom } from '@/gedcom/parse'
import { suggestCenter } from '@/model/family'
import { PeopleIndex } from '@/model/search'
import type { FamilyTree } from '@/model/types'
import { saveToFile, type SaveResult } from './file'
import { clearTree, ConflictError, loadTree, type SavedTree, saveTree } from './storage'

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
  openTree(tree: FamilyTree, saved: SavedTree): void
  setHome(personId: string): void
  close(): Promise<void>
  /** Applies one change to the file's text. Throws, and changes nothing, when it cannot be done. */
  edit(label: string, change: (editor: GedcomEditor, tree: FamilyTree) => void): void
  /** Names of the edits that can be undone and redone */
  undoLabel?: string
  redoLabel?: string
  undo(): void
  redo(): void
  save(asNew?: boolean): Promise<SaveResult>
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

  const show = useCallback((next: OpenTree | undefined) => {
    latest.current = next
    setOpen(next)
  }, [])

  useEffect(() => {
    loadTree()
      .then((saved) => {
        if (!saved) return
        show(read(saved))
        revision.current = saved.revision
      })
      .catch((e) => console.warn('Could not reopen the saved tree', e))
      .finally(() => setLoading(false))
  }, [show])

  const persist = useCallback((saved: SavedTree, replace = false) => {
    writing.current = writing.current.then(async () => {
      const next = crypto.randomUUID()
      try {
        await saveTree({ ...saved, revision: next }, replace ? undefined : revision.current)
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
      openTree(tree, saved) {
        session.current++
        show({ tree, index: new PeopleIndex(tree), saved })
        setPast([])
        setFuture([])
        persist(saved, true)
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
        setPast([])
        setFuture([])
        show(undefined)
      },
      edit(label, change) {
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
        show(next)
        persist(next.saved)
        // Ask the browser not to clear this site's data when the disk fills up.
        void navigator.storage?.persist?.()
      },
      undoLabel: past.at(-1)?.label,
      redoLabel: future.at(-1)?.label,
      undo: () => move(past, setPast, setFuture),
      redo: () => move(future, setFuture, setPast),
      async save(asNew = false) {
        const before = latest.current!.saved
        const started = session.current
        const result = await saveToFile(before, asNew)
        const now = latest.current
        if (
          !now ||
          session.current !== started ||
          (result.status !== 'saved' && result.status !== 'downloaded')
        )
          return result
        const { status: _, ...file } = result
        const saved = { ...now.saved, ...file, dirty: now.saved.text !== before.text }
        // The file now holds this version, so every other version differs from it.
        const mark = (steps: Step[]) => steps.map((s) => ({ ...s, dirty: s.text !== before.text }))
        setPast(mark)
        setFuture(mark)
        show({ ...now, saved })
        persist(saved)
        return result
      },
    }
  }, [loading, open, storage, past, future, show, persist])

  // Edits live in the browser's storage. Only warn about leaving when that did not work.
  const atRisk = storage !== 'ok' && !!open?.saved.dirty
  useEffect(() => {
    if (!atRisk) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    addEventListener('beforeunload', warn)
    return () => removeEventListener('beforeunload', warn)
  }, [atRisk])

  return <Context value={value}>{children}</Context>
}

export function useTree(): TreeState {
  const v = use(Context)
  if (!v) throw new Error('useTree needs TreeProvider')
  return v
}
