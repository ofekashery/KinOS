import { GedcomError } from '../gedcom/parse'
import { type Entry, isSkipped, scanFolder, type StoredFiles } from './library'
import { readZip } from './zip'

/** A GEDCOM file that was found, with what came along with it */
export interface Found {
  name: string
  read(): Promise<File>
  /** Only for a folder this app can write to */
  handle?: FileSystemFileHandle
  folder?: FileSystemDirectoryHandle
  entries: Entry[]
  stored: StoredFiles
  /** Came from a folder that may hold much more than the tree */
  partial?: boolean
}

const isGedcom = (path: string) => /\.(ged|gedcom)$/i.test(path)
const none = () =>
  new GedcomError('There is no GEDCOM file (.ged) here. Choose the folder that has it at the top level.')

export async function openFolder(folder: FileSystemDirectoryHandle): Promise<Found[]> {
  const entries = await scanFolder(folder)
  const names = entries.map((e) => e.path).filter((p) => !p.includes('/') && isGedcom(p))
  if (!names.length) throw none()
  return Promise.all(
    names.sort().map(async (name) => {
      const handle = await folder.getFileHandle(name)
      return { name, handle, folder, entries, stored: new Map(), read: () => handle.getFile() }
    }),
  )
}

/** Folders in browsers that only let a page read them, and ZIP files */
export function openFiles(files: Map<string, File>): Found[] {
  const paths = [...files.keys()].filter((p) => !isSkipped(p))
  const geds = paths.filter((p) => !p.includes('/') && isGedcom(p)).sort()
  if (!geds.length) throw none()
  return geds.map((name) => ({
    name,
    entries: [],
    stored: new Map(paths.filter((p) => p !== name).map((p) => [p, { blob: files.get(p)! }])),
    read: () => Promise.resolve(files.get(name)!),
  }))
}

export function openZip(bytes: Uint8Array): Found[] {
  const all = Object.entries(readZip(bytes)).filter(([path]) => !isSkipped(path))
  const depth = (path: string) => path.split('/').length
  const top = Math.min(...all.filter(([p]) => isGedcom(p)).map(([p]) => depth(p)))
  const first = all.find(([p]) => isGedcom(p) && depth(p) === top)?.[0]
  if (!first) throw none()
  // Zipping a folder often puts everything inside one more folder.
  const root = first.slice(0, first.lastIndexOf('/') + 1)
  return openFiles(
    new Map(
      all
        .filter(([path]) => path.startsWith(root))
        .map(([path, data]) => {
          const name = path.slice(root.length)
          return [name, new File([data as Uint8Array<ArrayBuffer>], name)]
        }),
    ),
  )
}

/** From an <input webkitdirectory>, where every path starts with the name of the chosen folder */
export const pathsOf = (list: Iterable<File>) =>
  new Map([...list].map((f) => [f.webkitRelativePath.split('/').slice(1).join('/') || f.name, f]))

/** From a folder dropped in a browser that has no folder handles */
export async function readDropped(root: FileSystemDirectoryEntry): Promise<Map<string, File>> {
  const files = new Map<string, File>()
  const walk = async (dir: FileSystemDirectoryEntry, prefix: string) => {
    const reader = dir.createReader()
    for (;;) {
      // Gives at most 100 at a time
      const some = await new Promise<FileSystemEntry[]>((ok, fail) => reader.readEntries(ok, fail))
      if (!some.length) return
      for (const e of some) {
        const path = prefix + e.name
        if (isSkipped(path)) continue
        if (e.isDirectory) await walk(e as FileSystemDirectoryEntry, `${path}/`)
        else files.set(path, await new Promise((ok, fail) => (e as FileSystemFileEntry).file(ok, fail)))
      }
    }
  }
  await walk(root, '')
  return files
}
