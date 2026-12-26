import { ReactFlow, ReactFlowProvider } from '@xyflow/react'
import '@xyflow/react/dist/base.css'
import { type MouseEvent, type Ref, useEffect, useImperativeHandle, useLayoutEffect, useRef } from 'react'
import { lifespan } from '@/gedcom/dates'
import { type Cell, cellAt, type Fan, FAN_SPAN, FAN_START, HUB, ringInner, ringWidth } from '@/model/fan'
import { type ChartHandle, type ChartProps, lookAt, MIN_ZOOM, showAll, useChartView } from './chart-view'
import { drawFan, forgetTextWidths, SERIF } from './fan-renderer'

interface Props extends ChartProps {
  ref: Ref<ChartHandle>
  fan: Fan
  generations: number
}

const MAX_ZOOM = 400

/**
 * The fan chart. React Flow moves the view and reports clicks; the slices are painted on one layer
 * inside it, because it only knows rectangles and a fan can have thousands of people in view.
 */
export function FanChart(props: Props) {
  return (
    <ReactFlowProvider key={`${props.fan.root.person.id} ${props.generations}`}>
      <Slices {...props} />
    </ReactFlowProvider>
  )
}

function whole(fan: Fan, generations: number) {
  const last = Math.min(generations, fan.rings.length) - 1
  const r = last > 0 ? ringInner(last) + ringWidth(last) : HUB
  const bottom = last > 0 ? Math.max(HUB, r * Math.sin(FAN_START + FAN_SPAN)) : HUB
  return showAll({ left: -r, right: r, top: -r, bottom })
}

function closeTo(c: Cell, insets: Pick<Props, 'insetRight' | 'insetBottom'>) {
  if (c.gen === 0) return lookAt({ x: 0, y: -HUB }, 0.5, insets)
  const mid = ringInner(c.gen) + ringWidth(c.gen) / 2
  const a = (c.a0 + c.a1) / 2
  const height = (c.a1 - c.a0) * mid
  // Close enough to read, but keep the ends of the cell on screen. In very large trees
  // cells are so thin that a readable name (14px) has to win over that.
  const wholeCell = (0.85 * (innerWidth - insets.insetRight)) / ringWidth(c.gen)
  const close = Math.min(36 / height, Math.max(wholeCell, 14 / height))
  const zoom = Math.max(close, Math.min(0.8, (0.45 * (innerHeight - insets.insetBottom)) / height))
  return lookAt(
    { x: Math.cos(a) * mid, y: Math.sin(a) * mid },
    Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom)),
    insets,
  )
}

function Slices(props: Props) {
  const { ref, fan, generations, selected, onSelect, onZoom } = props
  const repaint = useRef(() => {})
  const { flow, flyTo, zoomBy, fit, onKey, flowProps } = useChartView({
    home() {
      const cell = selected && fan.byPerson.get(selected)?.[0]
      return cell && cell.gen < generations ? closeTo(cell, props) : whole(fan, generations)
    },
    whole: () => whole(fan, generations),
    maxZoom: MAX_ZOOM,
    onZoom,
    onMove: () => repaint.current(),
  })
  const canvas = useRef<HTMLCanvasElement>(null)
  const tip = useRef<HTMLDivElement>(null)
  const hovered = useRef<Cell>(undefined)
  const frame = useRef(0)
  const latest = useRef(props)
  useLayoutEffect(() => {
    latest.current = props
  })

  useImperativeHandle(ref, () => ({
    zoomBy,
    fit,
    focus(key) {
      const [gen, i] = key.split(':').map(Number)
      const cell = fan.rings[gen]?.[i]
      if (cell) flyTo(closeTo(cell, latest.current))
    },
  }))

  const paint = () => {
    frame.current = 0
    const c = canvas.current
    if (!c) return
    const w = c.clientWidth
    const h = c.clientHeight
    const dpr = devicePixelRatio || 1
    const [pw, ph] = [Math.round(w * dpr), Math.round(h * dpr)]
    if (!pw || !ph) return
    if (c.width !== pw) c.width = pw
    if (c.height !== ph) c.height = ph
    const v = flow.getViewport()
    const cam = { x: (w / 2 - v.x) / v.zoom, y: (h / 2 - v.y) / v.zoom, k: v.zoom }
    const now = latest.current
    drawFan(
      c.getContext('2d')!,
      { fan: now.fan, generations: now.generations, selected: now.selected, hovered: hovered.current },
      cam,
      w,
      h,
      dpr,
    )
  }
  useLayoutEffect(() => {
    repaint.current = () => {
      if (!frame.current) frame.current = requestAnimationFrame(paint)
    }
  })

  useEffect(() => repaint.current(), [fan, generations, selected])
  useEffect(() => {
    const observer = new ResizeObserver(() => repaint.current())
    observer.observe(canvas.current!)
    const fonts = [`16px ${SERIF}`, `italic 16px ${SERIF}`]
    void Promise.all(fonts.map((f) => document.fonts.load(f, 'Aé אב'))).then(() => {
      forgetTextWidths()
      repaint.current()
    })
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame.current)
      frame.current = 0
    }
  }, [])

  const pick = (e: { clientX: number; clientY: number }) => {
    const p = flow.screenToFlowPosition({ x: e.clientX, y: e.clientY })
    return cellAt(fan, p.x, p.y, generations)
  }
  const point = (cell: Cell | undefined, e?: MouseEvent) => {
    if (cell !== hovered.current) {
      hovered.current = cell
      repaint.current()
    }
    const t = tip.current!
    t.style.display = cell ? 'block' : 'none'
    if (!e) return
    ;(e.currentTarget as HTMLElement).style.cursor = cell ? 'pointer' : ''
    if (!cell) return
    const p = cell.person
    const years = lifespan(p.birth?.date, p.death?.date, p.isDeceased)
    t.firstElementChild!.textContent = p.name.full
    t.lastElementChild!.textContent = years ? `  ·  ${years}` : ''
    const x = Math.min(innerWidth - t.offsetWidth - 8, Math.max(8, e.clientX - t.offsetWidth / 2))
    t.style.transform = `translate(${x}px, ${e.clientY < 50 ? e.clientY + 22 : e.clientY - 40}px)`
  }

  return (
    <div className="absolute inset-0 overflow-hidden">
      <ReactFlow
        {...flowProps}
        nodes={[]}
        aria-label={`Fan chart of the ancestors of ${fan.root.person.name.full}. Use search to open a person. Arrow keys move, plus and minus zoom, 0 shows everything.`}
        onKeyDown={onKey}
        onPaneClick={(e) => onSelect(pick(e)?.person.id)}
        onPaneMouseMove={(e) => point(e.buttons ? undefined : pick(e), e)}
        onPaneMouseLeave={(e) => point(undefined, e)}
        onMove={() => point(undefined)}
      >
        <canvas ref={canvas} className="pointer-events-none absolute inset-0 size-full" />
      </ReactFlow>
      <div className="pointer-events-none absolute inset-x-0 top-0 h-20 bg-linear-to-b from-background to-transparent" />
      <div
        ref={tip}
        className="pointer-events-none absolute top-0 left-0 hidden max-w-72 rounded-full bg-foreground/90 px-3 py-1.5 text-xs whitespace-pre text-background shadow-float"
      >
        <bdi />
        <span />
      </div>
    </div>
  )
}
