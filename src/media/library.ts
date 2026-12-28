import { isOnline } from './kind'

/** One file beside the tree. The path starts at the folder of the GEDCOM file. */
export interface Entry {
  path: string
  load(): Promise<Blob>
}

/** Files kept in this browser: ones that are not in the folder yet, or all of them when there is no folder */
export interface StoredFile {
  blob: Blob
  /** Added here, rather than opened with the tree. Written only while the tree uses it. */
  added?: boolean
}
export type StoredFiles = Map<string, StoredFile>

/**
 * A copy that no longer depends on the file on disk. A chosen file stops being readable when it is
 * moved or changed.
 */
export const detach = async (file: Blob) => new Blob([await file.arrayBuffer()], { type: file.type })

const tidy = (path: string) => path.normalize('NFC').toLowerCase()
const lastPart = (path: string) => path.slice(path.lastIndexOf('/') + 1)

/** Finds files by the way a GEDCOM file names them, which is often a path on another computer. */
export class Library {
  private readonly exact = new Map<string, Entry>()
  private readonly loose = new Map<string, Entry>()
  /** Undefined where several files share a name, because then a name alone proves nothing */
  private readonly byName = new Map<string, Entry | undefined>()

  constructor(readonly entries: Entry[] = []) {
    for (const e of entries) {
      this.exact.set(e.path.normalize('NFC'), e)
      this.loose.set(tidy(e.path), e)
    }
    for (const e of this.exact.values()) {
      const name = tidy(lastPart(e.path))
      this.byName.set(name, this.byName.has(name) ? undefined : e)
    }
  }

  find(file: string): Entry | undefined {
    if (isOnline(file)) return undefined
    const direct = this.exact.get(file.normalize('NFC'))
    if (direct) return direct
    const plain = file
      .replace(/^file:\/*/i, '')
      .replace(/\\/g, '/')
      .replace(/^(\.?\/)+/, '')
    const ways = [plain]
    try {
      ways.push(decodeURIComponent(plain))
    } catch {
      // A % that is part of the name
    }
    for (const way of ways) {
      const found = this.loose.get(tidy(way)) ?? this.byName.get(tidy(lastPart(way)))
      if (found) return found
    }
    return undefined
  }
}

/** Added files come last, so they win over a file in the folder with the same path. */
export const libraryOf = (folder: Entry[], stored: StoredFiles) =>
  new Library([
    ...folder,
    ...[...stored].map(([path, { blob }]) => ({ path, load: () => Promise.resolve(blob) })),
  ])

/** The files the tree names, by their paths */
export const usedPaths = (library: Library, named: string[]) =>
  new Set(named.flatMap((file) => library.find(file)?.path ?? []))

/** A chosen folder can hold much more than the tree, so only its media is copied into the browser. */
export function onlyMedia(stored: StoredFiles, named: string[]): StoredFiles {
  const used = usedPaths(libraryOf([], stored), named)
  return new Map([...stored].filter(([path]) => used.has(path) || /^media\//i.test(path)))
}

/** Everything in the folder except hidden files and backups */
export async function scanFolder(folder: FileSystemDirectoryHandle): Promise<Entry[]> {
  const entries: Entry[] = []
  const walk = async (dir: FileSystemDirectoryHandle, prefix: string, depth: number) => {
    for await (const [name, handle] of dir.entries()) {
      if (isSkipped(prefix + name)) continue
      if (handle.kind === 'file')
        entries.push({ path: prefix + name, load: () => (handle as FileSystemFileHandle).getFile() })
      else if (depth < 8) await walk(handle as FileSystemDirectoryHandle, `${prefix}${name}/`, depth + 1)
    }
  }
  await walk(folder, '', 0)
  return entries
}

export const isSkipped = (path: string) =>
  /^backup(\/|$)/i.test(path) || /(^|\/)(\.|__MACOSX(\/|$)|node_modules(\/|$))/.test(path)

/** A path in media/ for a new file. The ending keeps it apart from files that others add meanwhile. */
export function newPath(name: string, unique = crypto.randomUUID().slice(0, 4)): string {
  const [, base, ext] = name.normalize('NFC').match(/^(.*?)(\.\w{1,5})?$/s)!
  const clean = [...base.replace(/[\s\p{Cc}\p{Cf}\\/:*?"<>|@#%]+/gu, '-').replace(/^[-.]+|[-.]+$/g, '')]
    .slice(0, 60)
    .join('')
  return `media/${clean || 'file'}-${unique}${(ext ?? '').toLowerCase()}`
}
