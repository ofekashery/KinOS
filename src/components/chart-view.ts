import { type Viewport, useOnViewportChange, useReactFlow } from '@xyflow/react'
import { interpolateZoom } from 'd3-interpolate'
import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from 'react'

/** What the page can ask of a chart, whichever one is shown */
export interface ChartHandle {
  zoomBy(factor: number): void
  fit(): void
  focus(key: string): void
  /** Moves just enough to keep a person and the button on them clear of the card */
  uncover?(personId: string): void
}

/** What both charts get from the page */
export interface ChartProps {
  selected?: string
  /** Pixels on the right covered by the person card */
  insetRight: number
  /** Pixels at the bottom covered by the card on small screens */
  insetBottom: number
  onSelect(personId: string | undefined): void
  onZoom(k: number): void
}

export const MIN_ZOOM = 0.03

type Insets = Pick<ChartProps, 'insetRight' | 'insetBottom'>

/** Puts a point of the chart in the middle of the part of the screen that is not covered */
export const lookAt = (
  p: { x: number; y: number },
  zoom: number,
  { insetRight, insetBottom }: Insets = { insetRight: 0, insetBottom: 0 },
): Viewport => ({
  x: (innerWidth - insetRight) / 2 - p.x * zoom,
  y: (innerHeight - insetBottom) / 2 - p.y * zoom,
  zoom,
})

export const showAll = (b: { left: number; top: number; right: number; bottom: number }) =>
  lookAt(
    { x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 },
    Math.max(
      MIN_ZOOM,
      Math.min((innerWidth - 48) / (b.right - b.left), (innerHeight - 150) / (b.bottom - b.top), 1.2),
    ),
  )

interface Options {
  /** Where the view begins */
  home(): Viewport
  whole(): Viewport
  maxZoom: number
  onZoom(k: number): void
  /** Called on every movement. React Flow keeps a single listener, so charts cannot add their own. */
  onMove?(): void
}

/** Moving and zooming, the same for both charts */
export function useChartView(options: Options) {
  const flow = useReactFlow()
  const [start] = useState(options.home)
  const latest = useRef(options)
  useLayoutEffect(() => {
    latest.current = options
  })
  /** Until the user moves the view, a resize lays it out again: from the start, or all of it. */
  const mode = useRef<'home' | 'whole' | 'free'>('home')

  const flyTo = (to: Viewport, now = false) => {
    mode.current = 'free'
    if (now || document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      void flow.setViewport(to)
      return
    }
    const [w, h] = [innerWidth, innerHeight]
    const from = flow.getViewport()
    const spot = (v: Viewport): [number, number, number] => [
      (w / 2 - v.x) / v.zoom,
      (h / 2 - v.y) / v.zoom,
      w / v.zoom,
    ]
    const duration = Math.min(1500, Math.max(350, interpolateZoom(spot(from), spot(to)).duration * 0.55))
    void flow.setViewport(to, { duration })
  }
  const zoomBy = (factor: number) => {
    const v = flow.getViewport()
    const zoom = Math.min(options.maxZoom, Math.max(MIN_ZOOM, v.zoom * factor))
    const keep = (at: number, size: number) => size / 2 - ((size / 2 - at) / v.zoom) * zoom
    flyTo({ x: keep(v.x, innerWidth), y: keep(v.y, innerHeight), zoom })
  }
  const fit = () => {
    flyTo(options.whole())
    mode.current = 'whole'
  }

  /** Arrows, plus, minus and 0. True when the key was one of them. */
  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    // Keys pressed in an open menu also arrive here, though it is elsewhere on the page.
    if (!e.currentTarget.contains(e.target as Element) || e.metaKey || e.ctrlKey || e.altKey) return false
    const move: Record<string, [number, number]> = {
      ArrowLeft: [90, 0],
      ArrowRight: [-90, 0],
      ArrowUp: [0, 90],
      ArrowDown: [0, -90],
    }
    if (move[e.key]) {
      const v = flow.getViewport()
      flyTo({ ...v, x: v.x + move[e.key][0], y: v.y + move[e.key][1] }, true)
    } else if (e.key === '+' || e.key === '=') zoomBy(1.5)
    else if (e.key === '-') zoomBy(1 / 1.5)
    else if (e.key === '0') fit()
    else return false
    e.preventDefault()
    return true
  }

  useOnViewportChange({
    onChange(v) {
      latest.current.onZoom(v.zoom)
      latest.current.onMove?.()
    },
  })
  useEffect(() => latest.current.onZoom(start.zoom), [start])
  useEffect(() => {
    const onResize = () => {
      if (mode.current !== 'free') void flow.setViewport(latest.current[mode.current]())
    }
    addEventListener('resize', onResize)
    return () => removeEventListener('resize', onResize)
  }, [flow])

  /** Settings of React Flow that both charts share: it shows and moves, but does not edit. */
  const flowProps = {
    tabIndex: 0,
    className: 'outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
    style: { background: 'transparent' },
    forceColorMode: 'light',
    defaultViewport: start,
    minZoom: MIN_ZOOM,
    maxZoom: options.maxZoom,
    nodesDraggable: false,
    nodesConnectable: false,
    elementsSelectable: false,
    zoomOnDoubleClick: false,
    deleteKeyCode: null,
    selectionKeyCode: null,
    // Without an event it was one of the flights above, not the user.
    onMoveStart: (e: MouseEvent | TouchEvent | null) => {
      if (e) mode.current = 'free'
    },
  } as const

  return { flow, flyTo, zoomBy, fit, onKey, flowProps }
}
