import { GedcomEditor } from '@/gedcom/edit'
import { type Library, type StoredFiles, usedPaths } from '@/media/library'
import { writeZip } from '@/media/zip'
import type { SavedTree } from './storage'

type Permission = { mode: 'read' | 'readwrite' }
declare global {
  interface FileSystemHandle {
    queryPermission?(p: Permission): Promise<PermissionState>
    requestPermission?(p: Permission): Promise<PermissionState>
  }
  interface DataTransferItem {
    getAsFileSystemHandle?(): Promise<FileSystemHandle | null>
  }
  interface Window {
    showSaveFilePicker?(options: {
      suggestedName: string
      types: { description: string; accept: Record<string, string[]> }[]
    }): Promise<FileSystemFileHandle>
    showDirectoryPicker?(options?: { id?: string } & Permission): Promise<FileSystemDirectoryHandle>
  }
}

/** 'copy' leaves the open file alone; 'folder' and 'zip' take the photos and documents along. */
export type SaveAs = 'same' | 'new' | 'copy' | 'folder' | 'zip'

export type SaveResult =
  | {
      status: 'saved'
      file: FileSystemFileHandle
      fileName: string
      fileTime: number
      folder?: FileSystemDirectoryHandle
      /** Paths that are now in the folder */
      written: string[]
    }
  /** The browser put it in the downloads folder; it cannot write to a chosen file */
  | { status: 'downloaded'; fileName: string }
  /** A copy is in the backup folder, and the open file is as it was */
  | { status: 'copied'; fileName: string }
  | { status: 'cancelled' }
  /** The file on disk is newer than the last save from here, so nothing was written */
  | { status: 'changed' }
  /** There are photos or documents, which need a folder or a ZIP file */
  | { status: 'place' }

export interface Files {
  library: Library
  stored: StoredFiles
  /** Every file the tree names */
  named: string[]
}

const baseName = (t: SavedTree) => t.fileName.replace(/\.(ged|gedcom)$/i, '')
/** The first save never suggests the name of the imported file, so the original stays as it was. */
const newName = (t: SavedTree) =>
  baseName(t).endsWith('KinOS') ? `${baseName(t)}.ged` : `${baseName(t)} KinOS.ged`

const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError'
const isMissing = (e: unknown) => e instanceof DOMException && e.name === 'NotFoundError'

export const allows = async (handle: FileSystemHandle, mode: Permission['mode'], ask = false) =>
  !handle.queryPermission ||
  (await handle.queryPermission({ mode })) === 'granted' ||
  (ask && (await handle.requestPermission?.({ mode })) === 'granted')

/** Undefined when it is not there */
const orMissing = <T>(p: Promise<T>) =>
  p.catch((e) => {
    if (isMissing(e)) return undefined
    throw e
  })

const contentOf = (t: SavedTree) =>
  new Blob(['\ufeff', new GedcomEditor(t.text).declareUtf8().toString()], {
    type: 'text/plain;charset=utf-8',
  })

/** The browser writes to a temporary file and swaps it in on close, so a failure keeps the old one. */
async function write(file: FileSystemFileHandle, content: Blob): Promise<number> {
  const out = await file.createWritable()
  await out.write(content)
  await out.close()
  return (await file.getFile()).lastModified
}

/** Writes a photo or document, but never over another file. */
async function writeNew(folder: FileSystemDirectoryHandle, path: string, content: Blob) {
  const parts = path.split('/')
  const name = parts.pop()!
  let dir = folder
  for (const part of parts) dir = await dir.getDirectoryHandle(part, { create: true })
  const there = await orMissing(dir.getFileHandle(name))
  if (!there) await write(await dir.getFileHandle(name, { create: true }), content)
  else if ((await there.getFile()).size !== content.size)
    throw new Error(`There already is another ${path} in the folder.`)
}

/** Files that were added and then taken back by an undo are left out. */
function toWrite({ library, stored, named }: Files) {
  const used = usedPaths(library, named)
  return [...stored].filter(([path, file]) => !file.added || used.has(path))
}

async function saveToFolder(
  t: SavedTree,
  folder: FileSystemDirectoryHandle,
  name: string,
  files: Files,
): Promise<SaveResult> {
  const old = await orMissing(folder.getFileHandle(name))
  if (old) {
    const backup = await folder.getDirectoryHandle('backup', { create: true })
    if (!(await orMissing(backup.getFileHandle(name))))
      await write(await backup.getFileHandle(name, { create: true }), await old.getFile())
  }
  // Media goes first, so the saved tree never names a file that is not there.
  const media = toWrite(files)
  for (const [path, { blob }] of media) await writeNew(folder, path, blob)
  const file = old ?? (await folder.getFileHandle(name, { create: true }))
  const fileTime = await write(file, contentOf(t))
  return { status: 'saved', file, fileName: name, fileTime, folder, written: media.map(([path]) => path) }
}

/** An empty folder is used as it is. Otherwise the tree gets a new folder inside the chosen one. */
async function chooseFolder(name: string): Promise<FileSystemDirectoryHandle | undefined> {
  const chosen = await window.showDirectoryPicker!({ id: 'kinos', mode: 'readwrite' }).catch((e) => {
    if (isAbort(e)) return undefined
    throw e
  })
  if (!chosen || (await chosen.keys().next()).done) return chosen
  for (let n = 1; ; n++) {
    const title = n > 1 ? `${name} ${n}` : name
    try {
      if (!(await orMissing(chosen.getDirectoryHandle(title))))
        return await chosen.getDirectoryHandle(title, { create: true })
    } catch (e) {
      // A file has this name
      if (!(e instanceof DOMException && e.name === 'TypeMismatchError')) throw e
    }
  }
}

function download(content: Blob, name: string): SaveResult {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(content)
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
  return { status: 'downloaded', fileName: name }
}

async function saveToZip(t: SavedTree, files: Files): Promise<SaveResult> {
  const used = usedPaths(files.library, files.named)
  const content = new Map<string, Uint8Array>()
  const add = async (path: string, blob: Blob) => content.set(path, new Uint8Array(await blob.arrayBuffer()))
  await add(t.fileName.replace(/(\.(ged|gedcom))?$/i, '.ged'), contentOf(t))
  for (const [path, { blob }] of toWrite(files)) await add(path, blob)
  for (const { path, load } of files.library.entries)
    if (!files.stored.has(path) && (used.has(path) || /^media\//i.test(path))) await add(path, await load())
  return download(new Blob([writeZip(content)], { type: 'application/zip' }), `${baseName(t)}.zip`)
}

export async function saveToFile(t: SavedTree, as: SaveAs, files: Files): Promise<SaveResult> {
  if (as === 'zip') return saveToZip(t, files)
  if (as === 'folder') {
    const folder = await chooseFolder(baseName(t))
    if (!folder) return { status: 'cancelled' }
    return saveToFolder(t, folder, `${baseName(t)}.ged`, files)
  }
  if (t.folder) {
    if (!(await allows(t.folder, 'readwrite', true))) return { status: 'cancelled' }
    if (as === 'copy' || as === 'new') {
      const time = new Date().toISOString().slice(0, 19).replace('T', ' ').replaceAll(':', '-')
      const fileName = `${baseName(t)} ${time}.ged`
      const backup = await t.folder.getDirectoryHandle('backup', { create: true })
      await write(await backup.getFileHandle(fileName, { create: true }), contentOf(t))
      return { status: 'copied', fileName: `backup/${fileName}` }
    }
    const current = await orMissing(t.folder.getFileHandle(t.fileName).then((f) => f.getFile()))
    if (current && current.lastModified !== t.fileTime) return { status: 'changed' }
    return saveToFolder(t, t.folder, t.fileName, files)
  }
  if (toWrite(files).length) return window.showDirectoryPicker ? { status: 'place' } : saveToZip(t, files)

  const content = contentOf(t)
  const save = async (file: FileSystemFileHandle): Promise<SaveResult> => {
    const fileTime = await write(file, content)
    return { status: 'saved', file, fileName: file.name, fileTime, written: [] }
  }
  if (t.file && as === 'same') {
    if (!(await allows(t.file, 'readwrite', true))) return { status: 'cancelled' }
    const current = await t.file.getFile().catch(() => undefined)
    // A moved or deleted file needs a new place.
    if (current) return current.lastModified === t.fileTime ? save(t.file) : { status: 'changed' }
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
    if (file) return save(file)
  }
  return download(content, newName(t))
}
