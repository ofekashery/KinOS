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
  /** When that file was last written by this app, to notice changes made elsewhere */
  fileTime?: number
  /** Changes with every write, to notice edits from another tab */
  revision?: string
}

/** Another tab has changed the tree since this one read it. */
export class ConflictError extends Error {}

const run = async <T>(
  mode: IDBTransactionMode,
  work: (s: IDBObjectStore, tx: IDBTransaction) => IDBRequest<T>,
): Promise<T> => {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('kinos', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('trees')
    open.onsuccess = () => resolve(open.result)
    open.onerror = () => reject(open.error)
  })
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction('trees', mode)
      const request = work(tx.objectStore('trees'), tx)
      tx.oncomplete = () => resolve(request.result)
      tx.onerror = tx.onabort = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}

export const loadTree = () => run<SavedTree | undefined>('readonly', (s) => s.get('current'))
export const clearTree = () => run('readwrite', (s) => s.delete('current'))

/** `expected` is the revision this tab last read or wrote; leave it out to replace whatever is there. */
export async function saveTree(t: SavedTree, expected?: string): Promise<void> {
  let conflict = false
  try {
    await run('readwrite', (s, tx) => {
      const read = s.get('current') as IDBRequest<SavedTree | undefined>
      read.onsuccess = () => {
        if (expected && read.result?.revision !== expected) {
          conflict = true
          tx.abort()
        } else s.put(t, 'current')
      }
      return read
    })
  } catch (e) {
    throw conflict ? new ConflictError() : e
  }
}
