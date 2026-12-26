import { useEffect, useRef, useState } from 'react'
import { CARD_H, ROW_H, type TreeCard, type TreeLayout, type Union } from '@/model/tree-layout'

interface Point {
  x: number
  y: number
}

const DURATION = 420
/** Moving more cards than this at once would stutter, so then they go straight to their place. */
const MAX_MOVING = 400

const still: Point = { x: 0, y: 0 }
const place = (c: TreeCard): Point => ({ x: c.x, y: c.row * ROW_H })
const average = (points: Point[]) => points.reduce((sum, p) => sum + p.x, 0) / points.length

/**
 * The lines of one family. They run to the middle of a card, which covers the end.
 * `offset` is how far a card is from its place while it is still moving there.
 */
export function linesOf(u: Union, offset: (c: TreeCard) => Point = () => still): string {
  const at = (c: TreeCard): Point => {
    const o = offset(c)
    return { x: c.x + o.x, y: c.row * ROW_H + o.y }
  }
  const [a, b] = u.parents.toSorted((p, q) => p.x - q.x).map(at)
  const kids = u.kids.map(at)
  const y = a?.y ?? kids[0].y - ROW_H
  const lane = y + CARD_H / 2 + 16
  const couple = !b ? '' : u.detour ? `M${a.x},${y}V${lane}H${b.x}V${b.y}` : `M${a.x},${y}L${b.x},${b.y}`
  if (!kids.length) return couple
  const bus = Math.max(y, u.bus + kids[0].y - u.kids[0].row * ROW_H)
  const x = u.stem + average((u.parents.length ? u.parents : u.kids).map(offset))
  const xs = kids.map((k) => k.x)
  const ends = a ? [...xs, x] : xs
  const stem = a ? `M${x},${u.detour ? lane : y}V${bus}` : ''
  const drops = !a && kids.length === 1 ? '' : kids.map((k) => `M${k.x},${bus}V${k.y}`).join('')
  return `${couple}${stem}M${Math.min(...ends)},${bus}H${Math.max(...ends)}${drops}`
}

/**
 * Lets cards and their lines glide to a new layout together. The layout itself is final at once;
 * only what is on screen lags behind it, written directly because this runs on every frame.
 */
export function useGlide(layout: TreeLayout) {
  const [arrived, setArrived] = useState(layout)
  const frame = useRef(0)
  /** How far each card still is from its place, and which ones are still fading in */
  const now = useRef(new Map<string, Point & { fresh: boolean; seen: number }>())
  useEffect(() => () => cancelAnimationFrame(frame.current), [])

  const glide = (
    root: HTMLElement,
    old: TreeLayout,
    /** The card that stays in place on screen, in the old and the new layout */
    held: { was: TreeCard; now: TreeCard } | undefined,
  ) => {
    cancelAnimationFrame(frame.current)
    const reduced = document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches
    const move = !reduced && layout.cards.length <= MAX_MOVING
    // The view moved along with the held card, so everyone starts from where they were on screen.
    const dx = held ? held.now.x - held.was.x : 0
    const dy = held ? (held.now.row - held.was.row) * ROW_H : 0
    const from = new Map<string, Point & { fresh: boolean; seen: number }>()
    if (move) {
      for (const c of layout.cards) {
        const to = place(c)
        const before = old.byKey.get(c.key)
        if (before) {
          const p = place(before)
          const left = now.current.get(c.key)
          from.set(c.key, {
            x: p.x + (left?.x ?? 0) + dx - to.x,
            y: p.y + (left?.y ?? 0) + dy - to.y,
            fresh: left?.fresh ?? false,
            seen: left?.seen ?? 1,
          })
        } else {
          // Newcomers come out of the person whose branch was opened.
          const p = held ? place(held.now) : to
          from.set(c.key, { x: p.x - to.x, y: p.y - to.y, fresh: true, seen: 0 })
        }
      }
    }

    const show = (left: number) => {
      now.current = new Map(
        [...from].map(([key, f]) => [
          key,
          { x: f.x * left, y: f.y * left, fresh: f.fresh, seen: 1 - (1 - f.seen) * left },
        ]),
      )
      const done = left === 0
      for (const el of root.querySelectorAll<HTMLElement>('.react-flow__node')) {
        const o = done ? undefined : now.current.get(el.dataset.id!)
        el.style.translate = o ? `${o.x}px ${o.y}px` : ''
        el.style.opacity = o?.fresh ? String(o.seen) : ''
        // Newcomers pass behind the people who were already there.
        el.style.zIndex = o?.fresh ? '-1' : el.classList.contains('selected') ? '1000' : '0'
      }
      root.querySelectorAll<SVGPathElement>('[data-lines] path').forEach((path, i) => {
        const u = layout.unions[i]
        if (!u) return
        path.setAttribute(
          'd',
          linesOf(u, (c) => now.current.get(c.key) ?? still),
        )
        const newcomer =
          !done && [...u.kids, ...u.parents.slice(1)].find((c) => now.current.get(c.key)?.fresh)
        path.style.opacity = newcomer ? String(now.current.get(newcomer.key)!.seen) : ''
      })
      if (done) now.current.clear()
    }

    if (!move) {
      show(0)
      setArrived(layout)
      return
    }
    // React Flow puts new cards on the page right after this commit, still before it is painted.
    queueMicrotask(() => show(1))
    const start = performance.now()
    const step = (time: number) => {
      const t = Math.min(1, Math.max(0, (time - start) / DURATION))
      show((1 - t) ** 3)
      if (t < 1) frame.current = requestAnimationFrame(step)
      else setArrived(layout)
    }
    frame.current = requestAnimationFrame(step)
  }

  /** While moving, cards outside the view are kept too: they may be on their way through it. */
  const moving = arrived !== layout && layout.cards.length <= MAX_MOVING
  return { glide, moving }
}
