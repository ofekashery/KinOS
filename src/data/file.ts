import { GedcomEditor } from '@/gedcom/edit'
import type { SavedTree } from './storage'

type Permission = { mode: 'readwrite' }
declare global {
  interface FileSystemHandle {
    queryPermission?(p: Permission): Promise<PermissionState>
    requestPermission?(p: Permission): Promise<PermissionState>
  }
  interface Window {
    showSaveFilePicker?(options: {
      suggestedName: string
      types: { description: string; accept: Record<string, string[]> }[]
    }): Promise<FileSystemFileHandle>
  }
}

export type SaveResult =
  | { status: 'saved'; file: FileSystemFileHandle; fileName: string; fileTime: number }
  /** The browser put it in the downloads folder; it cannot write to a chosen file */
  | { status: 'downloaded'; fileName: string }
  | { status: 'cancelled' }
  /** The file on disk is newer than the last save from here, so nothing was written */
  | { status: 'changed' }

/** The first save never suggests the name of the imported file, so the original stays as it was. */
const newName = (t: SavedTree) => {
  const base = t.fileName.replace(/\.(ged|gedcom)$/i, '')
  return base.endsWith('KinOS') ? `${base}.ged` : `${base} KinOS.ged`
}

const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError'

export async function saveToFile(t: SavedTree, asNew: boolean): Promise<SaveResult> {
  const content = new Blob(['\ufeff', new GedcomEditor(t.text).declareUtf8().toString()], {
    type: 'text/plain;charset=utf-8',
  })
  const write = async (file: FileSystemFileHandle): Promise<SaveResult> => {
    // The browser writes to a temporary file and swaps it in on close, so a failure keeps the old one.
    const out = await file.createWritable()
    await out.write(content)
    await out.close()
    const { lastModified } = await file.getFile()
    return { status: 'saved', file, fileName: file.name, fileTime: lastModified }
  }

  if (t.file && !asNew) {
    const allowed =
      (await t.file.queryPermission?.({ mode: 'readwrite' })) === 'granted' ||
      (await t.file.requestPermission?.({ mode: 'readwrite' })) === 'granted'
    if (!allowed) return { status: 'cancelled' }
    const current = await t.file.getFile().catch(() => undefined)
    // A moved or deleted file needs a new place.
    if (current) return current.lastModified === t.fileTime ? write(t.file) : { status: 'changed' }
  }
  if (window.showSaveFilePicker) {
    let file: FileSystemFileHandle | undefined
    try {
      file = await window.showSaveFilePicker({
        suggestedName: newName(t),
        types: [{ description: 'GEDCOM family tree', accept: { 'text/plain': ['.ged'] } }],
      })
    } catch (e) {
      if (isAbort(e)) return { status: 'cancelled' }
      // Some browsers have the function but do not allow it; download instead.
      console.warn('Could not choose a file', e)
    }
    if (file) return write(file)
  }
  const link = document.createElement('a')
  link.href = URL.createObjectURL(content)
  link.download = newName(t)
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
  return { status: 'downloaded', fileName: link.download }
}
