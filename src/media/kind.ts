import type { Media } from '../model/types'

const TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  heic: 'image/heic',
  pdf: 'application/pdf',
}

export const isOnline = (file: string) => /^https?:\/\//i.test(file)

const extension = (file: string) =>
  file
    .replace(/[?#].*$/, '')
    .match(/\.(\w+)$/)?.[1]
    .toLowerCase() ?? ''

/** Only types that are safe to show are known. SVG and HTML can contain scripts, so they are not. */
export const mimeOf = (file: string): string | undefined => TYPES[extension(file)]

const typeOf = ({ file, format = '' }: Pick<Media, 'file' | 'format'>) => {
  const stated = format.toLowerCase()
  // Links often have no extension, so there the stated format decides.
  return mimeOf(file) ?? TYPES[stated] ?? (Object.values(TYPES).includes(stated) ? stated : undefined)
}

export const isImage = (m: Pick<Media, 'file' | 'format'>) => !!typeOf(m)?.startsWith('image/')
export const isPdf = (m: Pick<Media, 'file' | 'format'>) => typeOf(m) === 'application/pdf'
export const nameOf = (file: string) => file.split(/[\\/]/).at(-1) || file
