import { yearLabel } from '@/gedcom/dates'
import {
  type Cell,
  type Fan,
  FAN_SPAN,
  FAN_START,
  firstEndingAfter,
  HUB,
  ringInner,
  ringWidth,
} from '@/model/fan'
import type { Person } from '@/model/types'
import { initials } from '@/model/family'

/** World point in the middle of the screen, and pixels per world unit */
interface Camera {
  x: number
  y: number
  k: number
}

const BACKGROUND = [248, 247, 241]
const BRANCHES = [
  [214, 204, 187],
  [190, 218, 185],
  [184, 204, 222],
  [222, 194, 198],
]
const INK = '#2a2823'
const INK_SOFT = '#6c675c'
export const SERIF = "'Newsreader Variable', 'Frank Ruhl Libre Variable', Georgia, serif"
const TAU = Math.PI * 2

const fills = new Map<number, string>()
export function branchColor(branch: number, gen: number): string {
  const key = branch * 100 + gen
  let c = fills.get(key)
  if (!c) {
    const t = Math.min(0.6, (gen - 1) * 0.04)
    c = `rgb(${BRANCHES[branch].map((v, i) => Math.round(v + (BACKGROUND[i] - v) * t)).join(' ')})`
    fills.set(key, c)
  }
  return c
}

const widths = new Map<string, number>()
/** Width of the text at 1px font size */
export function unitWidth(ctx: CanvasRenderingContext2D, text: string): number {
  let w = widths.get(text)
  if (w === undefined) {
    ctx.font = `100px ${SERIF}`
    w = ctx.measureText(text).width / 100
    widths.set(text, w)
  }
  return w
}
/** Measurements taken before the web fonts arrive are wrong. */
export const forgetTextWidths = () => widths.clear()

const labels = new WeakMap<Person, { names: string[]; years: string }>()
/** Name variants from longest to shortest, and compact years */
export function labelsFor(p: Person) {
  let l = labels.get(p)
  if (!l) {
    const { full, given, surname } = p.name
    const first = given.split(' ')[0]
    const short = first && surname ? `${[...first][0]}. ${surname}` : ''
    const b = yearLabel(p.birth?.date),
      d = yearLabel(p.death?.date)
    l = {
      names: [full, first && surname ? `${first} ${surname}` : '', short, first || surname].filter(Boolean),
      years: b && d ? `${b} – ${d}` : b ? `b. ${b}` : d ? `d. ${d}` : '',
    }
    labels.set(p, l)
  }
  return l
}

/** Angles and radii that can appear in the viewport, so that off-screen cells cost nothing. */
function visibleRange(cam: Camera, w: number, h: number) {
  const hw = w / 2 / cam.k,
    hh = h / 2 / cam.k
  const left = cam.x - hw,
    right = cam.x + hw,
    top = cam.y - hh,
    bottom = cam.y + hh
  const corners = [
    [left, top],
    [right, top],
    [right, bottom],
    [left, bottom],
  ]
  const rMax = Math.max(...corners.map(([x, y]) => Math.hypot(x, y)))
  if (left <= 0 && right >= 0 && top <= 0 && bottom >= 0) {
    return { rMin: 0, rMax, spans: [[FAN_START, FAN_START + FAN_SPAN]] }
  }
  const rMin = Math.hypot(Math.max(left, 0, -right), Math.max(top, 0, -bottom))
  const mid = Math.atan2(cam.y, cam.x)
  let lo = 0,
    hi = 0
  for (const [x, y] of corners) {
    let d = Math.atan2(y, x) - mid
    if (d > Math.PI) d -= TAU
    if (d < -Math.PI) d += TAU
    lo = Math.min(lo, d)
    hi = Math.max(hi, d)
  }
  const spans = [0, TAU, -TAU]
    .map((s) => [Math.max(FAN_START, mid + lo + s), Math.min(FAN_START + FAN_SPAN, mid + hi + s)])
    .filter(([a, b]) => b > a)
  return { rMin, rMax, spans }
}

export interface Scene {
  fan: Fan
  generations: number
  selected?: string
  hovered?: Cell
}

export function drawFan(
  ctx: CanvasRenderingContext2D,
  scene: Scene,
  cam: Camera,
  w: number,
  h: number,
  dpr: number,
) {
  const { fan, generations } = scene
  const { k } = cam
  const toWorld = () =>
    ctx.setTransform(dpr * k, 0, 0, dpr * k, dpr * (w / 2 - cam.x * k), dpr * (h / 2 - cam.y * k))
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, w, h)
  const view = visibleRange(cam, w, h)
  const readable: Cell[] = []

  toWorld()
  for (let gen = 1; gen < Math.min(generations, fan.rings.length); gen++) {
    const r0 = ringInner(gen),
      r1 = r0 + ringWidth(gen)
    if (r1 < view.rMin || r0 > view.rMax) continue
    const ring = fan.rings[gen]
    const wedge = (a0: number, a1: number) => {
      ctx.beginPath()
      ctx.arc(0, 0, r1, a0, a1)
      ctx.arc(0, 0, r0, a1, a0, true)
      ctx.closePath()
    }
    for (const [lo, hi] of view.spans) {
      let run: { a0: number; a1: number; branch: number } | undefined
      const flush = () => {
        if (!run) return
        ctx.fillStyle = branchColor(run.branch, gen)
        // A sliver thinner than a pixel would vanish; give it a visible minimum.
        wedge(run.a0, Math.max(run.a1, run.a0 + 0.6 / (r1 * k)))
        ctx.fill()
        run = undefined
      }
      for (let i = firstEndingAfter(ring, lo); i < ring.length && ring[i].a0 < hi; i++) {
        const c = ring[i]
        const height = (c.a1 - c.a0) * r0 * k
        if (height < 2.5) {
          // Too thin to tell apart: draw neighbours as one shape.
          if (run && run.branch === c.branch && (c.a0 - run.a1) * r1 * k < 0.5) run.a1 = c.a1
          else {
            flush()
            run = { a0: c.a0, a1: c.a1, branch: c.branch }
          }
          continue
        }
        flush()
        ctx.fillStyle = branchColor(c.branch, gen)
        wedge(c.a0, c.a1)
        ctx.fill()
        ctx.strokeStyle = `rgb(248 247 241 / ${Math.min(0.9, height / 14)})`
        ctx.lineWidth = 1 / k
        ctx.stroke()
        if (height >= 8) readable.push(c)
      }
      flush()
    }
  }

  const outline = (c: Cell, color: string, width: number) => {
    if (c.gen >= generations) return
    ctx.beginPath()
    if (c.gen === 0) ctx.arc(0, 0, HUB * 0.94, 0, TAU)
    else {
      const r0 = ringInner(c.gen)
      const a1 = Math.max(c.a1, c.a0 + 2 / (r0 * k))
      ctx.arc(0, 0, r0 + ringWidth(c.gen), c.a0, a1)
      ctx.arc(0, 0, r0, a1, c.a0, true)
      ctx.closePath()
      ctx.fillStyle = 'rgb(42 40 35 / 0.07)'
      ctx.fill()
    }
    ctx.strokeStyle = color
    ctx.lineWidth = width / k
    ctx.stroke()
  }

  // Center
  ctx.fillStyle = '#fffefb'
  ctx.beginPath()
  ctx.arc(0, 0, HUB * 0.94, 0, TAU)
  ctx.fill()

  if (scene.selected) for (const c of fan.byPerson.get(scene.selected) ?? []) outline(c, INK, 1.75)
  if (scene.hovered) outline(scene.hovered, INK_SOFT, 1)

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const place = (x: number, y: number, rotation: number) => {
    ctx.setTransform(dpr, 0, 0, dpr, dpr * ((x - cam.x) * k + w / 2), dpr * ((y - cam.y) * k + h / 2))
    ctx.rotate(rotation)
  }
  for (const c of readable) {
    const ringPx = ringWidth(c.gen) * k
    const available = ringPx - 10
    // Below this only the shortest names fit, which looks random.
    if (ringPx < 40) continue
    const r = ringInner(c.gen) + ringWidth(c.gen) / 2
    const height = (c.a1 - c.a0) * r * k
    const { names, years } = labelsFor(c.person)
    const cap = Math.min(24, 8 + ringPx * 0.055, height * 0.72)
    let text = '',
      size = 0
    for (const name of ringPx < 75 ? names.slice(-1) : names) {
      const s = Math.min(cap, available / unitWidth(ctx, name))
      if (s >= (ringPx < 75 ? 6 : 7.5)) {
        text = name
        size = Math.floor(s * 2) / 2
        break
      }
    }
    if (!text) continue
    const mid = (c.a0 + c.a1) / 2
    place(Math.cos(mid) * r, Math.sin(mid) * r, Math.cos(mid) < 0 ? mid + Math.PI : mid)
    const yearSize = Math.max(7, size * 0.66)
    const twoLines =
      years !== '' &&
      height > size + yearSize + 7 &&
      ringPx > 70 &&
      yearSize * unitWidth(ctx, years) < available
    ctx.fillStyle = INK
    ctx.font = `${size}px ${SERIF}`
    ctx.fillText(text, 0, twoLines ? -yearSize * 0.55 : 0)
    if (twoLines) {
      ctx.fillStyle = INK_SOFT
      ctx.font = `${yearSize}px ${SERIF}`
      ctx.fillText(years, 0, size * 0.62)
    }
  }

  const hub = HUB * k
  if (hub > 16) {
    const { names, years } = labelsFor(fan.root.person)
    place(0, 0, 0)
    ctx.fillStyle = '#efede5'
    ctx.beginPath()
    ctx.arc(0, -hub * 0.2, hub * 0.38, 0, TAU)
    ctx.fill()
    ctx.fillStyle = INK_SOFT
    ctx.font = `italic ${hub * 0.32}px ${SERIF}`
    ctx.fillText(initials(fan.root.person), 0, -hub * 0.18)
    const name = hub * 0.2 >= 9 ? names[0] : (names[1] ?? names[0])
    const size = Math.min(26, Math.max(8, hub * 0.2), (hub * 1.6) / unitWidth(ctx, name))
    if (size >= 7) {
      ctx.fillStyle = INK
      ctx.font = `${size}px ${SERIF}`
      ctx.fillText(name, 0, hub * 0.4)
      if (years && size >= 11) {
        ctx.fillStyle = INK_SOFT
        ctx.font = `${size * 0.7}px ${SERIF}`
        ctx.fillText(years, 0, hub * 0.4 + size * 1.05)
      }
    }
  }
}
