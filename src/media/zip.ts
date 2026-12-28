import { type Unzipped, unzipSync, type Zippable, zipSync } from 'fflate'
import { GedcomError } from '../gedcom/parse'

const MAX_BYTES = 1_500_000_000

export function readZip(bytes: Uint8Array): Unzipped {
  let total = 0
  try {
    return unzipSync(bytes, {
      filter: (f) => {
        total += f.originalSize
        if (total > MAX_BYTES)
          throw new GedcomError('This ZIP file is too large. Unzip it and open the folder instead.')
        return !f.name.endsWith('/')
      },
    })
  } catch (e) {
    if (e instanceof GedcomError) throw e
    throw new GedcomError('This ZIP file is damaged, or of a kind that cannot be opened here.')
  }
}

/** Photos are already compressed, so only the text is. */
export function writeZip(files: Map<string, Uint8Array>): Uint8Array<ArrayBuffer> {
  const content: Zippable = {}
  for (const [path, bytes] of files) content[path] = [bytes, { level: /\.ged$/i.test(path) ? 6 : 0 }]
  return zipSync(content) as Uint8Array<ArrayBuffer>
}
