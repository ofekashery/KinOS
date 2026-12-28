import {
  MiniMap,
  type Node,
  type NodeProps,
  ReactFlow,
  ReactFlowProvider,
  useViewportStore,
  type Viewport,
  ViewportPortal,
} from '@xyflow/react'
import '@xyflow/react/dist/base.css'
import { PlusIcon } from 'lucide-react'
import {
  createContext,
  type CSSProperties,
  type KeyboardEvent,
  memo,
  type Ref,
  use,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
} from 'react'
import { DropdownMenu, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useSmallPhoto } from '@/components/media'
import { cn } from '@/lib/utils'
import { CARD_H, CARD_W, ROW_H, siblingsKey, type TreeCard, type TreeLayout } from '@/model/tree-layout'
import type { FamilyTree } from '@/model/types'
import { type ChartHandle, type ChartProps, lookAt, showAll, useChartView } from './chart-view'
import type { EditRequest } from './edit-dialog'
import { branchColor, labelsFor } from './fan-renderer'
import { AddRelativeMenu } from './person-card'
import { linesOf, useGlide } from './tree-motion'

interface Props extends ChartProps {
  ref: Ref<ChartHandle>
  tree: FamilyTree
  layout: TreeLayout
  centerId: string
  /** The view starts over when this changes, but not when the tree grows to show someone */
  limit: number | undefined
  onToggle(id: string, open: boolean): void
  onEdit(request: EditRequest): void
}

type PersonNode = Node<{ card: TreeCard; isCenter: boolean }, 'person'>

interface Actions {
  tree: FamilyTree
  /** 0: only boxes, 1: names too, 2: also buttons. Far away the rest is unreadable, and slow. */
  detail: number
  toggle(key: string, open: boolean, card: TreeCard): void
  edit(request: EditRequest, card: TreeCard): void
}
const ActionsContext = createContext<Actions | undefined>(undefined)

const nodeTypes = { person: memo(PersonBox) }

/** The family tree. `layoutTree` decides where everyone goes; React Flow shows and moves it. */
export function TreeChart(props: Props) {
  return (
    <ReactFlowProvider key={`${props.centerId} ${props.limit ?? ''}`}>
      <Tree {...props} />
    </ReactFlowProvider>
  )
}

const place = (c: TreeCard) => ({ x: c.x, y: c.row * ROW_H })

function startView(props: Props): Viewport {
  const { layout, selected } = props
  const card = selected && layout.byPerson.get(selected)?.[0]
  if (card) return lookAt(place(card), 0.95, props)
  const whole = showAll(layout.bounds)
  // Wide trees would open as unreadable specks, so start near the center instead.
  // With nobody below the center, use the room for ancestors.
  return whole.zoom >= 0.7
    ? whole
    : lookAt({ x: 0, y: -ROW_H * (layout.bounds.bottom < ROW_H ? 1.5 : 0.5) }, 0.7, props)
}

function Tree(props: Props) {
  const { ref, tree, layout, centerId, selected, onSelect, onToggle, onEdit, onZoom } = props
  const { flow, flyTo, zoomBy, fit, onKey, flowProps } = useChartView({
    home: () => startView(props),
    whole: () => showAll(layout.bounds),
    maxZoom: 3,
    onZoom,
  })
  const detail = useViewportStore((s) => (s.transform[2] < 0.25 ? 0 : s.transform[2] < 0.42 ? 1 : 2))

  const latest = useRef(props)
  useLayoutEffect(() => {
    latest.current = props
  })

  const nodes = useMemo(
    () =>
      layout.cards.map((card) => {
        const node: PersonNode = {
          id: card.key,
          type: 'person',
          // Keyboard focus is drawn on the card itself, which has round corners.
          className: 'group/node outline-none',
          position: { x: card.x - CARD_W / 2, y: card.row * ROW_H - CARD_H / 2 },
          width: CARD_W,
          height: CARD_H,
          data: { card, isCenter: card.person.id === centerId },
          ariaLabel: card.person.name.full,
        }
        return node
      }),
    [layout, centerId],
  )
  const shown = useMemo(
    () => nodes.map((n) => (n.data.card.person.id === selected ? { ...n, selected: true } : n)),
    [nodes, selected],
  )

  // Adding people or opening a branch moves the others. Whoever the user is looking at stays put.
  const root = useRef<HTMLDivElement>(null)
  const { glide, moving } = useGlide(layout)
  const move = useRef(glide)
  useLayoutEffect(() => {
    move.current = glide
  })
  const held = useRef<string>(undefined)
  const before = useRef(layout)
  useLayoutEffect(() => {
    const old = before.current
    if (old === layout) return
    before.current = layout
    const find = (l: TreeLayout) =>
      (held.current && l.byKey.get(held.current)) ||
      (latest.current.selected ? l.byPerson.get(latest.current.selected)?.[0] : undefined)
    const was = find(old)
    const now = was && (layout.byKey.get(was.key) ?? find(layout))
    held.current = undefined
    move.current(root.current!, old, was && now ? { was, now } : undefined)
    if (!was || !now) return
    const v = flow.getViewport()
    void flow.setViewport({
      ...v,
      x: v.x - (now.x - was.x) * v.zoom,
      y: v.y - (now.row - was.row) * ROW_H * v.zoom,
    })
  }, [layout, flow])

  useImperativeHandle(ref, () => ({
    zoomBy,
    fit,
    focus(key) {
      const card = layout.byKey.get(key)
      if (card) flyTo(lookAt(place(card), 0.95, latest.current))
    },
    uncover(personId) {
      const card = layout.byPerson.get(personId)?.[0]
      if (!card) return
      const { insetRight, insetBottom } = latest.current
      const v = flow.getViewport()
      const inside = (at: number, room: number, size: number) =>
        size < 2 * room ? size / 2 : Math.min(size - room, Math.max(room, at))
      const x = card.x * v.zoom + v.x
      const y = card.row * ROW_H * v.zoom + v.y
      const dx = inside(x, 110, innerWidth - insetRight) - x
      const dy = inside(y, 80, innerHeight - insetBottom) - y
      if (dx || dy) flyTo({ ...v, x: v.x + dx, y: v.y + dy })
    },
  }))

  const actions = useMemo<Actions>(
    () => ({
      tree,
      detail,
      toggle(key, open, card) {
        held.current = card.key
        onToggle(key, open)
      },
      edit(request, card) {
        held.current = card.key
        onEdit(request)
      },
    }),
    [tree, detail, onToggle, onEdit],
  )

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const target = e.target as HTMLElement
    const card = target.matches('.react-flow__node') && layout.byKey.get(target.dataset.id!)
    if (onKey(e) || !card || (e.key !== 'Enter' && e.key !== ' ')) return
    onSelect(card.person.id)
    e.preventDefault()
  }

  return (
    <div ref={root} className="absolute inset-0">
      <ActionsContext value={actions}>
        <ReactFlow
          {...flowProps}
          aria-label={`Family tree around ${tree.people.get(centerId)?.name.full}. Tab moves between people and Enter opens one. Arrow keys move, plus and minus zoom, 0 shows everything.`}
          onKeyDown={onKeyDown}
          nodes={shown}
          nodeTypes={nodeTypes}
          onNodeClick={(e, n) => {
            // A click in the add menu also arrives here, though the menu is elsewhere on the page.
            if (e.currentTarget.contains(e.target as Element)) onSelect(n.data.card.person.id)
          }}
          onPaneClick={() => onSelect(undefined)}
          onlyRenderVisibleElements={!moving}
        >
          <ViewportPortal>
            <Lines layout={layout} />
          </ViewportPortal>
          {!props.insetRight && !props.insetBottom && (
            <MiniMap
              pannable
              zoomable
              position="bottom-right"
              className="overflow-hidden rounded-xl bg-card shadow-float max-md:hidden"
              nodeColor={(n) => fillOf((n as PersonNode).data)}
              maskColor="rgb(248 247 241 / 0.7)"
            />
          )}
        </ReactFlow>
      </ActionsContext>
      <div className="pointer-events-none absolute inset-x-0 top-0 h-20 bg-linear-to-b from-background to-transparent" />
    </div>
  )
}

/** All the lines of the tree, behind the cards */
const Lines = memo(function Lines({ layout }: { layout: TreeLayout }) {
  // Far away, lines have to be thicker to stay visible. Steps keep this from changing on every frame.
  const width = useViewportStore((s) => Math.max(1.5, 2 ** Math.round(-Math.log2(s.transform[2]))))
  const paths = useMemo(() => layout.unions.map((u) => linesOf(u)), [layout])
  return (
    <svg
      aria-hidden
      data-lines
      className="pointer-events-none absolute top-0 left-0 -z-10 size-px overflow-visible"
      fill="none"
      stroke="#c9c3b4"
      strokeWidth={width}
      strokeLinejoin="round"
    >
      {paths.map((d, i) => (
        <path key={i} d={d} />
      ))}
    </svg>
  )
})

/** Direct ancestors carry the full branch color; their relatives a lighter one. */
const fillOf = ({ card, isCenter }: PersonNode['data']) =>
  isCenter ? '#2a2823' : card.branch < 0 ? '#fffefb' : branchColor(card.branch, card.direct ? 1 : 12)

function PersonBox({ data, selected }: NodeProps<PersonNode>) {
  const { card, isCenter } = data
  const { tree, detail, toggle, edit } = use(ActionsContext)!
  const { person } = card
  const { years } = labelsFor(person)
  const fill = fillOf(data)
  const photo = useSmallPhoto(person.photo)
  return (
    <div
      title={[person.name.full, years].filter(Boolean).join('  ·  ')}
      className={cn(
        'group relative flex size-full cursor-pointer flex-col items-center justify-center rounded-xl px-2.5 text-center',
        isCenter ? 'text-background' : 'text-foreground',
        // One frame at a time: a border under it would show as a second line.
        selected
          ? 'ring-2 ring-(color:--frame)'
          : 'hover:ring-1 hover:ring-(color:--frame) group-focus-visible/node:ring-2 group-focus-visible/node:ring-(color:--frame)',
        card.branch < 0 && !isCenter && !selected && 'ring-1 ring-border',
      )}
      style={
        {
          background: fill,
          // The card's own color, darker. The center card is nearly black, so its frame is lighter.
          '--frame': `color-mix(in oklab, ${fill}, ${isCenter ? 'white' : 'black'} 35%)`,
        } as CSSProperties
      }
    >
      {detail > 0 && (
        <div className={cn('flex max-w-full items-center gap-2', photo && 'w-full text-start')}>
          {photo && <img src={photo} alt="" className="size-9 shrink-0 rounded-full object-cover" />}
          <div className="flex min-w-0 flex-col">
            <bdi className="max-w-full truncate font-serif text-[17px] leading-tight">{person.name.full}</bdi>
            {years && <span className="text-[11px] opacity-70">{years}</span>}
          </div>
        </div>
      )}
      {detail > 1 && (
        <>
          {card.toggle && (
            <Pill
              className="bottom-0 left-1/2 -translate-x-1/2 translate-y-1/2"
              open={card.toggle === 'open'}
              count={card.hidden}
              what="spouses and descendants"
              onToggle={(o) => toggle(person.id, o, card)}
            />
          )}
          {card.siblings && (
            <Pill
              className={cn(
                '-bottom-1',
                card.siblings.side < 0 ? 'left-0 -translate-x-1/2' : 'right-0 translate-x-1/2',
              )}
              open={card.siblings.open}
              count={card.siblings.count}
              what="siblings"
              onToggle={(o) => toggle(siblingsKey(person.id), o, card)}
            />
          )}
          <DropdownMenu>
            <DropdownMenuTrigger
              title="Add a relative"
              aria-label={`Add a relative of ${person.name.full}`}
              onClick={(e) => e.stopPropagation()}
              className={cn(
                'nopan absolute -top-2 -right-2 grid size-5 place-items-center rounded-full border border-background bg-foreground text-background opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-popup-open:opacity-100',
                // Touch screens have no hover, so there the button is on the selected card instead.
                selected ? '[@media(hover:none)]:opacity-100' : '[@media(hover:none)]:hidden',
              )}
            >
              <PlusIcon className="size-3" />
            </DropdownMenuTrigger>
            <AddRelativeMenu tree={tree} person={person} onEdit={(request) => edit(request, card)} />
          </DropdownMenu>
        </>
      )}
    </div>
  )
}

function Pill({
  open,
  count,
  what,
  className,
  onToggle,
}: {
  open: boolean
  count: number
  what: string
  className: string
  onToggle(open: boolean): void
}) {
  const label = `${open ? 'Hide' : 'Show'} ${what}`
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation()
        onToggle(!open)
      }}
      className={cn(
        'nopan absolute h-[22px] min-w-[22px] rounded-full border bg-card px-1.5 text-[11px] font-medium text-foreground hover:bg-foreground hover:text-background',
        className,
      )}
    >
      {open ? '−' : `+${count}`}
    </button>
  )
}
