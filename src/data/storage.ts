import type { StoredFile, StoredFiles } from '@/media/library'

/** Keeps the open tree, with its edits, in this browser only (IndexedDB). It is a working copy, not a backup. */
export interface SavedTree {
  fileName: string
  text: string
  encoding: string
  centerId: string
  /** True when there are edits that are not in a file yet */
  dirty?: boolean
  /** The file on disk that "Save" writes to, where the browser supports it */
  file?: FileSystemFileHandle
  /** The folder of that file, which also has the photos and documents */
  folder?: FileSystemDirectoryHandle
  /** When that file was last written by this app, to notice changes made elsewhere */
  fileTime?: number
  /** Changes with every write, to notice edits from another tab */
  revision?: string
}

/** Another tab has changed the tree since this one read it. */
export class ConflictError extends Error {}

const run = async <T>(
  mode: IDBTransactionMode,
  work: (trees: IDBObjectStore, media: IDBObjectStore, tx: IDBTransaction) => IDBRequest<T>,
): Promise<T> => {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('kinos', 2)
    open.onupgradeneeded = (e) => {
      if (e.oldVersion < 1) open.result.createObjectStore('trees')
      open.result.createObjectStore('media')
    }
    open.onsuccess = () => resolve(open.result)
    open.onerror = () => reject(open.error)
  })
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(['trees', 'media'], mode)
      const request = work(tx.objectStore('trees'), tx.objectStore('media'), tx)
      tx.oncomplete = () => resolve(request.result)
      tx.onerror = tx.onabort = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}

export const loadTree = () => run<SavedTree | undefined>('readonly', (s) => s.get('current'))
export const loadFiles = async (): Promise<StoredFiles> => {
  const files: StoredFiles = new Map()
  await run('readonly', (_, media) => {
    const all = media.openCursor()
    all.onsuccess = () => {
      if (!all.result) return
      files.set(all.result.key as string, all.result.value as StoredFile)
      all.result.continue()
    }
    return all
  })
  return files
}
export const clearTree = () =>
  run('readwrite', (s, media) => {
    media.clear()
    return s.delete('current')
  })

export interface FileChanges {
  /** Removes every other file */
  replace?: boolean
  put?: StoredFiles
  /** Paths of files that are now in the folder */
  drop?: string[]
}

/** `expected` is the revision this tab last read or wrote; leave it out to replace whatever is there. */
export async function saveTree(t: SavedTree, expected?: string, files: FileChanges = {}): Promise<void> {
  let conflict = false
  try {
    await run('readwrite', (s, media, tx) => {
      const read = s.get('current') as IDBRequest<SavedTree | undefined>
      read.onsuccess = () => {
        if (expected && read.result?.revision !== expected) {
          conflict = true
          tx.abort()
        } else {
          s.put(t, 'current')
          if (files.replace) media.clear()
          files.put?.forEach((file, path) => media.put(file, path))
          files.drop?.forEach((path) => media.delete(path))
        }
      }
      return read
    })
  } catch (e) {
    throw conflict ? new ConflictError() : e
  }
}
