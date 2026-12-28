import { ExternalLinkIcon, FileQuestionIcon, FileTextIcon, ImageIcon } from 'lucide-react'
import { createContext, use, useEffect, useRef, useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { isImage, isOnline, isPdf, mimeOf, nameOf } from '@/media/kind'
import { detach, type Entry, Library, newPath } from '@/media/library'
import type { Media } from '@/model/types'

/** The files of the tree on this page. Before a tree is opened, its preview has files of its own. */
export const LibraryContext = createContext(new Library())

const SMALL = 256
const small = new WeakMap<Entry, Promise<string | undefined>>()
let turn = 0
/** Few at a time: photos can be large, and a tree can have hundreds. */
const lanes: Promise<unknown>[] = Array.from({ length: 4 }, () => Promise.resolve())

async function shrink(entry: Entry): Promise<string | undefined> {
  try {
    const image = await createImageBitmap(await entry.load())
    const side = Math.min(image.width, image.height)
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = Math.min(SMALL, side)
    // Faces are usually near the top of a tall photo.
    const [x, y] = [(image.width - side) / 2, (image.height - side) / 4]
    const context = canvas.getContext('2d')!
    context.fillStyle = '#fffefb'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image, x, y, side, side, 0, 0, canvas.width, canvas.height)
    image.close()
    return canvas.toDataURL('image/jpeg', 0.85)
  } catch (e) {
    console.warn(`Could not show ${entry.path}`, e)
    return undefined
  }
}

const smallOf = (entry: Entry) => {
  let url = small.get(entry)
  if (!url) {
    const lane = turn++ % lanes.length
    url = lanes[lane].then(() => shrink(entry))
    lanes[lane] = url
    small.set(entry, url)
  }
  return url
}

/** A small square version of a photo; undefined while loading, or when it cannot be shown */
export function useSmallPhoto(media: Media | undefined): string | undefined {
  const library = use(LibraryContext)
  const entry = media && isImage(media) ? library.find(media.file) : undefined
  const [shown, setShown] = useState<{ entry: Entry; url?: string }>()
  useEffect(() => {
    if (!entry) return
    let stale = false
    void smallOf(entry).then((url) => !stale && setShown({ entry, url }))
    return () => {
      stale = true
    }
  }, [entry])
  return shown && shown.entry === entry ? shown.url : undefined
}

export const titleOf = (m: Media) => m.title || nameOf(m.file)

/** Gives files places in media/, ready to be added to the tree in one edit */
export const stage = (files: Iterable<File>) =>
  Promise.all(
    [...files].map(async (file) => ({
      name: file.name,
      blob: await detach(file),
      path: newPath(file.name),
      title: file.name.replace(/\.\w{1,5}$/, ''),
    })),
  )

/** Only PDF opens in a tab. Anything else could be a page with scripts, so it is downloaded. */
async function openFile(media: Media, entry: Entry) {
  const pdf = isPdf(media)
  const type = pdf ? 'application/pdf' : 'application/octet-stream'
  const url = URL.createObjectURL(new Blob([await entry.load()], { type }))
  const link = document.createElement('a')
  link.href = url
  if (pdf) link.target = '_blank'
  else link.download = nameOf(entry.path)
  link.rel = 'noopener'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 600_000)
}

/** A photo or document that opens when it is clicked. As a tile it shows the photo. */
export function MediaButton({ media, tile }: { media: Media; tile?: boolean }) {
  const library = use(LibraryContext)
  const photo = useSmallPhoto(media)
  const [open, setOpen] = useState(false)
  const [failed, setFailed] = useState(false)
  const online = isOnline(media.file)
  const entry = library.find(media.file)
  const title = titleOf(media)
  const Icon = online
    ? ExternalLinkIcon
    : !entry
      ? FileQuestionIcon
      : isImage(media)
        ? ImageIcon
        : FileTextIcon
  const state = failed ? 'Could not be opened' : online ? 'Online' : entry ? undefined : 'Not in the folder'

  const className = tile
    ? 'relative grid aspect-square w-full place-items-center overflow-hidden rounded-xl bg-muted text-start enabled:hover:opacity-90'
    : 'flex w-full min-w-0 items-center gap-2 rounded-lg bg-secondary px-2.5 py-1.5 text-start enabled:hover:bg-accent'
  const content =
    tile && photo ? (
      <img src={photo} alt={title} className="size-full object-cover" />
    ) : (
      <span
        className={cn(
          'flex min-w-0 items-center gap-2',
          tile && 'w-full flex-col p-2 text-center text-xs text-muted-foreground',
        )}
      >
        <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="max-w-full truncate" dir="auto">
          {title}
        </span>
        {state && <span className="shrink-0 text-xs text-muted-foreground">{state}</span>}
      </span>
    )

  if (online) {
    return (
      <a href={media.file} target="_blank" rel="noopener noreferrer" title={media.file} className={className}>
        {content}
      </a>
    )
  }
  return (
    <>
      <button
        type="button"
        disabled={!entry}
        title={entry ? title : media.file}
        className={className}
        onClick={() => {
          setFailed(false)
          if (isImage(media)) setOpen(true)
          else openFile(media, entry!).catch(() => setFailed(true))
        }}
      >
        {content}
      </button>
      {open && entry && <Viewer media={media} entry={entry} onClose={() => setOpen(false)} />}
    </>
  )
}

function Viewer({ media, entry, onClose }: { media: Media; entry: Entry; onClose(): void }) {
  const [url, setUrl] = useState<string>()
  const [failed, setFailed] = useState(false)
  const made = useRef<string>(undefined)
  useEffect(() => {
    let stale = false
    entry.load().then(
      (blob) => {
        if (stale) return
        made.current = URL.createObjectURL(new Blob([blob], { type: mimeOf(entry.path) }))
        setUrl(made.current)
      },
      () => setFailed(true),
    )
    return () => {
      stale = true
      if (made.current) URL.revokeObjectURL(made.current)
    }
  }, [entry])
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[94dvh] w-fit max-w-[94vw] flex-col gap-3 p-3 sm:max-w-[94vw]">
        <DialogTitle className="truncate ps-1 pe-10 font-serif text-xl" dir="auto">
          {titleOf(media)}
        </DialogTitle>
        <DialogDescription className="sr-only">{entry.path}</DialogDescription>
        {failed ? (
          <div className="p-6 text-center">
            <p className="text-muted-foreground">This browser cannot show this photo.</p>
            <button
              type="button"
              className="mt-2 font-medium underline underline-offset-4"
              onClick={() => void openFile({ ...media, format: undefined }, entry).catch(() => undefined)}
            >
              Download it
            </button>
          </div>
        ) : (
          url && (
            <img
              src={url}
              alt={titleOf(media)}
              onError={() => setFailed(true)}
              className="min-h-0 max-w-full rounded-lg object-contain"
            />
          )
        )}
      </DialogContent>
    </Dialog>
  )
}
