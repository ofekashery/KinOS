import { Navigate, useNavigate, useParams, useSearch } from '@tanstack/react-router'
import {
  ArrowLeftIcon,
  ChevronDownIcon,
  EyeIcon,
  LayersIcon,
  MaximizeIcon,
  MinusIcon,
  PlusIcon,
  FocusIcon,
  Redo2Icon,
  RefreshCwIcon,
  SaveIcon,
  SearchIcon,
  Undo2Icon,
} from 'lucide-react'
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ChartHandle } from '@/components/chart-view'
import { EditDialog, type EditRequest } from '@/components/edit-dialog'
import { FanChart } from '@/components/fan-chart'
import { ImportReport } from '@/components/import-report'
import { OnlineFiles, onlineFiles } from '@/components/online-files'
import { PersonCard } from '@/components/person-card'
import { PersonPicker } from '@/components/person-picker'
import { TreeChart } from '@/components/tree-chart'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import type { SaveAs } from '@/data/file'
import { type OpenTree, useTree } from '@/data/tree-context'
import { GedcomError } from '@/gedcom/parse'
import { cn } from '@/lib/utils'
import { buildFan } from '@/model/fan'
import { Kinship } from '@/model/kinship'
import { layoutTree, pathTo } from '@/model/tree-layout'

export function TreePage() {
  const { loading, open } = useTree()
  if (loading)
    return <p className="grid h-full place-items-center text-muted-foreground">Opening your tree…</p>
  if (!open) return <Navigate to="/" replace />
  return <TreeView open={open} />
}

const Float = ({ className, children }: { className?: string; children: ReactNode }) => (
  <div className={cn('absolute z-10 flex items-center rounded-full bg-card p-1 shadow-float', className)}>
    {children}
  </div>
)

const ViewItem = ({ value, title, text }: { value: string; title: string; text: string }) => (
  <DropdownMenuRadioItem value={value} closeOnClick className="py-2">
    <span>
      <span className="block">{title}</span>
      <span className="block text-xs text-muted-foreground">{text}</span>
    </span>
  </DropdownMenuRadioItem>
)

const isMac = navigator.platform.startsWith('Mac')

function TreeView({ open }: { open: OpenTree }) {
  const { tree, index, saved } = open
  const {
    storage,
    setHome,
    close,
    undo,
    redo,
    undoLabel,
    redoLabel,
    save,
    reload,
    locked,
    fileChanged,
    library,
  } = useTree()
  const navigate = useNavigate()
  const { personId } = useParams({ strict: false })
  const search = useSearch({ strict: false })
  const chart = useRef<ChartHandle>(null)
  const [dialog, setDialog] = useState<
    'search' | 'center' | 'report' | 'remove' | 'changed' | 'place' | 'online'
  >()
  const [editing, setEditing] = useState<EditRequest>()
  const [notice, setNotice] = useState<string>()
  const zoomLabel = useRef<HTMLSpanElement>(null)
  const [limit, setLimit] = useState<number>()

  const home = tree.people.get(saved.centerId)!
  const center = (search.center && tree.people.get(search.center)) || home
  const person = personId ? tree.people.get(personId) : undefined
  const fan = useMemo(() => buildFan(tree, center), [tree, center])
  const kinship = useMemo(() => new Kinship(tree, center), [tree, center])
  const view = search.view ?? 'fan'

  // The family tree also draws siblings, so it stays usable with fewer ancestors than the fan.
  const [maxDepth, usualDepth] = useMemo(() => {
    if (view === 'fan') return [fan.rings.length, fan.rings.length]
    const within = (people: number) => {
      let sum = 0
      return fan.rings.findIndex((r) => (sum += r.length) > people)
    }
    const upTo = (people: number, least: number) => {
      const i = within(people)
      return i < 0 ? fan.rings.length : Math.max(Math.min(least, fan.rings.length), i)
    }
    return [upTo(1000, 2), upTo(16, 4)]
  }, [fan, view])

  const path = useMemo(
    () => (view === 'tree' && person ? pathTo(tree, fan, person) : undefined),
    [view, tree, fan, person],
  )
  // Someone who was just added has to show up, wherever they belong.
  const [added, setAdded] = useState<string>()
  const addedPath = useMemo(() => {
    const p = view === 'tree' && added ? tree.people.get(added) : undefined
    return p && pathTo(tree, fan, p)
  }, [view, tree, fan, added])
  const [toggled, setToggled] = useState<ReadonlyMap<string, boolean>>(new Map())
  // Opening a person also opens the branches that lead to them. They can be closed again.
  const [revealed, setRevealed] = useState<(typeof path)[]>([])
  if (path !== revealed[0] || addedPath !== revealed[1]) {
    setRevealed([path, addedPath])
    const open = [path, addedPath].flatMap((p, i) => (p !== revealed[i] && p?.open) || [])
    if (open.some((id) => toggled.get(id) !== true)) {
      setToggled(new Map([...toggled, ...open.map((id) => [id, true] as const)]))
    }
  }

  // Never hide the person being viewed behind the generation limit.
  const needed =
    view === 'tree'
      ? Math.max(path?.generations ?? 1, addedPath?.generations ?? 1)
      : person && (fan.byPerson.get(person.id)?.[0].gen ?? 0) + 1
  const generations = Math.min(Math.max(limit ?? usualDepth, needed ?? 1), maxDepth)

  const layout = useMemo(
    () => (view === 'tree' ? layoutTree(tree, center, { generations, toggled }) : undefined),
    [view, tree, center, generations, toggled],
  )
  const spots: { key: string }[] = (person && (layout ?? fan).byPerson.get(person.id)) || []

  const go = useCallback(
    (id: string | undefined, centerId = center.id) => {
      const next = {
        center: centerId === home.id ? undefined : centerId,
        view: search.view,
      }
      if (id)
        void navigate({
          to: '/tree/$personId',
          params: { personId: id },
          search: next,
        })
      else void navigate({ to: '/tree', search: next })
    },
    [navigate, center.id, home.id, search.view],
  )

  // Move the view when a person is opened from anywhere except a click on the chart itself.
  const clicked = useRef<string>(undefined)
  const turn = useRef(0)
  const lookedAt = useRef('')
  const firstSpot = spots[0]?.key
  const request = `${view} ${center.id} ${personId}`
  useEffect(() => {
    // Opening a branch rebuilds the drawing; that alone is no reason to move.
    if (lookedAt.current === request) return
    lookedAt.current = request
    turn.current = 0
    if (firstSpot && personId) {
      if (clicked.current === personId) chart.current?.uncover?.(personId)
      else chart.current?.focus(firstSpot)
    }
    clicked.current = undefined
  }, [request, firstSpot, personId])

  const saveFile = useCallback(
    async (as?: SaveAs) => {
      try {
        const result = await save(as)
        if (result.status === 'changed' || result.status === 'place') setDialog(result.status)
        else if (result.status === 'copied') setNotice(`Your version is in ${result.fileName}`)
        else if (result.status === 'saved') setNotice(`Saved to ${result.fileName}`)
        else if (result.status === 'downloaded')
          setNotice(`${result.fileName} is in your downloads. Each save here makes a new file.`)
      } catch (e) {
        console.error(e)
        setNotice('The tree could not be saved. Your changes are still kept in this browser.')
      }
    },
    [save],
  )
  const readAgain = useCallback(
    async (discard?: boolean) => {
      try {
        const result = await reload(discard)
        if (result === 'conflict') setDialog('changed')
        else if (result === 'reloaded')
          setNotice('The tree was read again. Undo brings back what was here before.')
        else if (result === 'same') setNotice('The tree is up to date.')
      } catch (e) {
        console.error(e)
        setNotice(
          e instanceof GedcomError
            ? `The file has a problem, so the tree here stayed as it was. ${e.message}`
            : 'The folder could not be read. It may have been moved or deleted.',
        )
      }
    },
    [reload],
  )
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(undefined), 7000)
    return () => clearTimeout(timer)
  }, [notice])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        if (!editing) setDialog((d) => (d === 'search' ? undefined : 'search'))
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        if (!editing && !dialog) void saveFile()
      } else if ((e.metaKey || e.ctrlKey) && ['z', 'y'].includes(e.key.toLowerCase())) {
        // Inside a form these belong to the text being typed.
        if (editing || dialog) return
        e.preventDefault()
        if (e.shiftKey || e.key.toLowerCase() === 'y') redo()
        else undo()
      } else if (
        e.key === 'Escape' &&
        personId &&
        !e.defaultPrevented &&
        !document.querySelector('[role=dialog],[role=menu]')
      )
        go(undefined)
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [go, personId, editing, dialog, saveFile, undo, redo])

  const showNext = () => {
    if (!spots.length) return
    chart.current?.focus(spots[turn.current % spots.length].key)
    turn.current++
  }

  const describe = useCallback(
    (p: { id: string }) =>
      p.id === center.id ? 'Center of this tree' : kinship.describe(tree.people.get(p.id)!),
    [kinship, center, tree],
  )
  const boost = useCallback((id: string) => fan.byPerson.has(id), [fan])
  const suggestions = useMemo(() => fan.rings.slice(0, 3).flatMap((r) => r.map((c) => c.person)), [fan])
  const wide = innerWidth >= 768
  const status =
    notice ??
    (storage === 'conflict'
      ? 'This tree was changed in another tab. Reload to see it there. Changes you make here are lost unless you save them to a file.'
      : storage === 'failed'
        ? 'This browser could not keep a copy of your tree. Save it to a file before you leave.'
        : view === 'fan' && fan.rings.length === 1
          ? `No parents are recorded for ${center.name.full}. Open their card to add them, or choose another center person.`
          : view === 'fan' && fan.truncated
            ? `This tree is very large. Showing the first ${fan.rings.length} generations.`
            : undefined)

  const toggle = useCallback(
    (id: string, isOpen: boolean) => setToggled((t) => new Map(t).set(id, isOpen)),
    [],
  )
  const chartProps = {
    ref: chart,
    selected: person?.id,
    insetRight: person && wide ? 432 : 0,
    insetBottom: person && !wide ? innerHeight * 0.62 : 0,
    onZoom: (k: number) => {
      // Written directly: this runs on every frame, and rendering the page that often is slow.
      if (zoomLabel.current) zoomLabel.current.textContent = `${Math.round(k * 100).toLocaleString('en')}%`
    },
    onSelect: (id: string | undefined) => {
      clicked.current = id
      if (id !== personId) go(id)
    },
  }

  return (
    <main className="relative h-full overflow-hidden">
      <h1 className="sr-only">Family tree of {center.name.full}</h1>
      {layout ? (
        <TreeChart
          {...chartProps}
          tree={tree}
          layout={layout}
          centerId={center.id}
          limit={limit}
          onToggle={toggle}
          onEdit={setEditing}
        />
      ) : (
        <FanChart {...chartProps} fan={fan} generations={generations} />
      )}

      <div className="absolute top-3 left-3 z-10 flex max-w-[calc(100%-9.5rem)] flex-wrap items-center gap-2">
        <DropdownMenu>
          <DropdownMenuTrigger
            render={<Button variant="ghost" className="h-10 rounded-full bg-card px-4 shadow-float" />}
          >
            <img src="/logo.svg" alt="KinOS" className="h-4 w-auto" />
            <ChevronDownIcon className="size-3.5 text-muted-foreground" />
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-60">
            <p className="truncate px-1.5 py-1 text-xs text-muted-foreground">{saved.fileName}</p>
            <DropdownMenuItem onClick={() => void saveFile()}>
              {saved.folder ? 'Save to folder' : 'Save to file'}
            </DropdownMenuItem>
            {!saved.folder && !library.entries.length && (
              <DropdownMenuItem onClick={() => void saveFile('new')}>Save as a new file</DropdownMenuItem>
            )}
            <DropdownMenuItem onClick={() => void saveFile('zip')} disabled={locked}>
              Save a copy as ZIP
            </DropdownMenuItem>
            {saved.file && (
              <DropdownMenuItem onClick={() => void readAgain()}>
                {saved.folder ? 'Reload from folder' : 'Reload from file'}
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => setDialog('center')}>Change center person</DropdownMenuItem>
            <DropdownMenuItem onClick={() => setDialog('report')}>Import report</DropdownMenuItem>
            {onlineFiles(tree) > 0 && (
              <DropdownMenuItem onClick={() => setDialog('online')}>Download linked files</DropdownMenuItem>
            )}
            <DropdownMenuItem onClick={() => void navigate({ to: '/' })}>Open another tree</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={() => setDialog('remove')}>
              Remove from this browser
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {(undoLabel || redoLabel) && (
          <Float className="static">
            <Button
              variant="ghost"
              size="icon"
              className="rounded-full"
              disabled={!undoLabel}
              aria-label={undoLabel ? `Undo: ${undoLabel}` : 'Undo'}
              title={undoLabel ? `Undo: ${undoLabel}` : 'Undo'}
              onClick={undo}
            >
              <Undo2Icon />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="rounded-full"
              disabled={!redoLabel}
              aria-label={redoLabel ? `Redo: ${redoLabel}` : 'Redo'}
              title={redoLabel ? `Redo: ${redoLabel}` : 'Redo'}
              onClick={redo}
            >
              <Redo2Icon />
            </Button>
          </Float>
        )}
        {saved.dirty && (
          <Button
            className="h-10 rounded-full px-4 shadow-float"
            title="Your changes are kept in this browser. Save to put them in a file."
            onClick={() => void saveFile()}
          >
            <SaveIcon /> {saved.folder ? 'Save to folder' : 'Save to file'}
          </Button>
        )}
        {(locked || fileChanged) && (
          <Button
            variant="ghost"
            className="h-10 rounded-full bg-card px-4 shadow-float"
            title={
              locked
                ? 'Your browser asks again before KinOS can read the photos in the folder.'
                : 'Another program, such as your AI agent, changed the file.'
            }
            onClick={() => void readAgain()}
          >
            <RefreshCwIcon /> {locked ? 'Reconnect folder' : 'Load new version'}
          </Button>
        )}
        {center.id !== home.id && (
          <Button
            variant="ghost"
            className="h-10 max-w-56 rounded-full bg-card px-4 shadow-float"
            onClick={() => go(undefined, home.id)}
          >
            <ArrowLeftIcon className="rtl:rotate-180" />{' '}
            <span className="truncate">
              Back to <bdi>{home.name.given || home.name.full}</bdi>
            </span>
          </Button>
        )}
      </div>

      <Float className={cn('top-3 right-3', person && 'md:hidden')}>
        <Button variant="ghost" className="rounded-full px-3" onClick={() => setDialog('search')}>
          <SearchIcon /> Search{' '}
          <kbd className="ms-2 hidden font-sans text-xs text-muted-foreground sm:inline">
            {isMac ? '⌘K' : 'Ctrl K'}
          </kbd>
        </Button>
      </Float>

      {status && (
        <p
          role="status"
          className={cn(
            'absolute left-3 z-20 max-w-sm rounded-xl bg-card px-4 py-2.5 text-sm shadow-float',
            person && !wide ? 'top-28' : 'bottom-16 max-sm:bottom-28',
          )}
        >
          <bdi>{status}</bdi>
        </p>
      )}

      <div
        className={cn(
          'absolute inset-x-3 bottom-3 z-10 flex w-fit flex-wrap items-center gap-2',
          person && 'max-md:hidden',
        )}
      >
        <Float className="static">
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="ghost" className="rounded-full px-3" />}>
              <LayersIcon /> {generations} {generations === 1 ? 'generation' : 'generations'}{' '}
              <ChevronDownIcon className="size-3.5 text-muted-foreground" />
            </DropdownMenuTrigger>
            <DropdownMenuContent side="top" className="w-44">
              <DropdownMenuRadioGroup
                value={generations}
                onValueChange={(v: number) => {
                  setLimit(v)
                  setAdded(undefined)
                }}
              >
                {Array.from({ length: maxDepth }, (_, i) => maxDepth - i)
                  .filter((g) => g > 1 || maxDepth === 1)
                  .map((g) => (
                    <DropdownMenuRadioItem key={g} value={g} closeOnClick>
                      {g === fan.rings.length ? `All ${g}` : g}
                    </DropdownMenuRadioItem>
                  ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </Float>
        <Float className="static">
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="ghost" className="rounded-full px-3" />}>
              <EyeIcon /> {view === 'tree' ? 'Family tree' : 'Fan chart'}{' '}
              <ChevronDownIcon className="size-3.5 text-muted-foreground" />
            </DropdownMenuTrigger>
            <DropdownMenuContent side="top" className="w-64">
              <DropdownMenuRadioGroup
                value={view}
                onValueChange={(v: string) => {
                  setLimit(undefined)
                  void navigate({
                    to: '.',
                    search: {
                      center: search.center,
                      view: v === 'tree' ? 'tree' : undefined,
                    },
                  })
                }}
              >
                <ViewItem value="fan" title="Fan chart" text="Direct ancestors, all at once" />
                <ViewItem value="tree" title="Family tree" text="Ancestors, siblings, cousins and children" />
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </Float>
        <Float className="static">
          <Button
            variant="ghost"
            size="icon"
            className="rounded-full"
            aria-label="Zoom out"
            onClick={() => chart.current?.zoomBy(1 / 1.6)}
          >
            <MinusIcon />
          </Button>
          <span ref={zoomLabel} className="w-13 text-center text-xs tabular-nums" />
          <Button
            variant="ghost"
            size="icon"
            className="rounded-full"
            aria-label="Zoom in"
            onClick={() => chart.current?.zoomBy(1.6)}
          >
            <PlusIcon />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="rounded-full"
            aria-label="Show the whole tree"
            title="Show the whole tree"
            onClick={() => chart.current?.fit()}
          >
            <FocusIcon />
          </Button>
        </Float>
        {document.fullscreenEnabled && (
          <Float className="static max-sm:hidden">
            <Button
              variant="ghost"
              size="icon"
              className="rounded-full"
              aria-label="Full screen"
              title="Full screen"
              onClick={() =>
                void (document.fullscreenElement
                  ? document.exitFullscreen()
                  : document.documentElement.requestFullscreen())
              }
            >
              <MaximizeIcon />
            </Button>
          </Float>
        )}
      </div>

      {person && (
        <PersonCard
          tree={tree}
          person={person}
          center={center}
          relation={kinship.describe(person)}
          positions={spots.length}
          view={view}
          onShow={showNext}
          onCenter={() => go(person.id, person.id)}
          onOpen={go}
          onEdit={setEditing}
          onClose={() => go(undefined)}
        />
      )}

      {editing && (
        <EditDialog
          key={JSON.stringify(editing)}
          request={editing}
          describe={describe}
          onClose={() => setEditing(undefined)}
          onAdded={setAdded}
          onDeleted={() => go(undefined)}
        />
      )}

      <Dialog
        open={!!dialog}
        onOpenChange={(o) => {
          if (!o) setDialog(undefined)
        }}
      >
        {(dialog === 'search' || dialog === 'center') && (
          <DialogContent
            showCloseButton={false}
            className="top-[18%] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-lg"
          >
            <DialogTitle className="sr-only">
              {dialog === 'search' ? 'Search people' : 'Change center person'}
            </DialogTitle>
            <PersonPicker
              index={index}
              autoFocus
              describe={describe}
              boost={boost}
              suggestions={suggestions}
              placeholder={dialog === 'search' ? 'Search by name or year' : 'Who should be at the center?'}
              onPick={(p) => {
                setDialog(undefined)
                if (dialog === 'search') go(p.id)
                else {
                  setHome(p.id)
                  void navigate({ to: '/tree', search: { view: search.view } })
                }
              }}
            />
          </DialogContent>
        )}
        {dialog === 'report' && (
          <DialogContent className="max-h-[80dvh] overflow-y-auto sm:max-w-lg">
            <DialogHeader>
              <DialogTitle className="font-serif text-2xl">Import report</DialogTitle>
              <DialogDescription className="truncate">{saved.fileName}</DialogDescription>
            </DialogHeader>
            <ImportReport report={tree.report} locked={locked} />
          </DialogContent>
        )}
        {dialog === 'changed' && (
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="font-serif text-2xl">This file changed elsewhere</DialogTitle>
              <DialogDescription>
                {saved.fileName} was changed by another program, and you have changes here that are not in it.
                {saved.folder
                  ? ' Keep a copy of your version in the backup folder, and then load the new one.'
                  : ' Save your version as a new file to keep both.'}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setDialog(undefined)}>
                Not now
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  setDialog(undefined)
                  void readAgain(true)
                }}
              >
                Load without mine
              </Button>
              {saved.folder ? (
                <Button
                  onClick={async () => {
                    setDialog(undefined)
                    const copy = await save('copy').catch(() => undefined)
                    if (copy?.status !== 'copied') setNotice('No copy could be saved, so nothing was loaded.')
                    else await readAgain(true)
                  }}
                >
                  Keep a copy and load
                </Button>
              ) : (
                <Button
                  onClick={() => {
                    setDialog(undefined)
                    void saveFile('new')
                  }}
                >
                  Save as a new file
                </Button>
              )}
            </DialogFooter>
          </DialogContent>
        )}
        {dialog === 'place' && (
          <DialogContent>
            <DialogHeader>
              <DialogTitle className="font-serif text-2xl">Where should this tree live?</DialogTitle>
              <DialogDescription>
                It has photos or documents, so it needs a folder. Choose where to put it, and KinOS makes the
                folder there. Your original file stays as it is.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => {
                  setDialog(undefined)
                  void saveFile('zip')
                }}
              >
                Save as ZIP
              </Button>
              <Button
                onClick={() => {
                  setDialog(undefined)
                  void saveFile('folder')
                }}
              >
                Choose a place
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
        {dialog === 'online' && (
          <DialogContent>
            <DialogHeader>
              <DialogTitle className="font-serif text-2xl">Download linked files</DialogTitle>
              <DialogDescription>
                {saved.dirty
                  ? 'You have changes that are not saved yet. Save them first, because your agent reads the saved file.'
                  : 'When your agent is done, open the folder it made, or reload it if it is already open here.'}
              </DialogDescription>
            </DialogHeader>
            <OnlineFiles tree={tree} fileName={saved.fileName} />
          </DialogContent>
        )}
        {dialog === 'remove' && (
          <DialogContent>
            <DialogHeader>
              <DialogTitle className="font-serif text-2xl">Remove this tree?</DialogTitle>
              <DialogDescription>
                {saved.dirty
                  ? 'You have changes that are not in a file yet. Removing the tree deletes them for good.'
                  : 'The copy in this browser will be deleted. Files on your computer are not affected.'}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setDialog(undefined)}>
                Keep it
              </Button>
              {saved.dirty && (
                <Button
                  onClick={() => {
                    setDialog(undefined)
                    void saveFile()
                  }}
                >
                  Save to file
                </Button>
              )}
              <Button variant="destructive" onClick={() => void close()}>
                Remove tree
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </main>
  )
}
