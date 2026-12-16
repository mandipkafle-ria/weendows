import { createHash } from 'node:crypto'
import type { CursorStyle } from '../../shared/types'
import { buildCursorFile, type CursorFileImage } from './cursor-file'
import { encodePngRgba } from './png'

/**
 * Procedural rasterizer for generated system-wide cursors.
 *
 * Electron's nativeImage cannot rasterize SVG data-URLs (spiked 2026-12:
 * createFromDataURL on an SVG returns an empty image while a PNG control
 * decodes fine), so the pixel/crosshair shapes are drawn directly and PNG-
 * encoded with node:zlib + manual chunks. Glow is intentionally NOT applied
 * here — it stays an in-app/preview-only effect (see src/shared/cursor.ts).
 */

export interface CursorAppearance {
  color: string
  size: number
  opacity: number
}

export type SystemRenderableStyle = Exclude<CursorStyle, 'system'>

/** Frames embedded in every generated .cur, largest last. */
export const CURSOR_FRAME_SIZES = [32, 48, 64] as const

/** Bump when the raster output changes so old cache files are ignored. */
const RASTER_VERSION = 2

/**
 * The classic arrow outline from src/shared/cursor.ts (pixelPath), expressed
 * as a closed polygon in a 16×18 design box: x 2..15, y 1..17.
 */
const PIXEL_POLYGON: ReadonlyArray<readonly [number, number]> = [
  [2, 1],
  [6, 1],
  [6, 3],
  [9, 3],
  [9, 5],
  [12, 5],
  [12, 7],
  [15, 7],
  [15, 12],
  [11, 12],
  [11, 14],
  [14, 14],
  [14, 17],
  [11, 17],
  [11, 15],
  [7, 15],
  [7, 12],
  [5, 12],
  [5, 8],
  [3, 8],
  [3, 6],
  [2, 6]
]

interface Rgb {
  r: number
  g: number
  b: number
}

/** Outline colour for the pixel arrow (mirrors stroke="#000000" in the SVG). */
const BLACK: Rgb = { r: 0, g: 0, b: 0 }

function parseHexColor(input: string): Rgb {
  const match = /^#([0-9a-f]{6})$/i.exec(input.trim())
  const hex = match?.[1]
  if (!hex) {
    return { r: 255, g: 255, b: 255 }
  }
  const value = Number.parseInt(hex, 16)
  return { r: (value >> 16) & 0xff, g: (value >> 8) & 0xff, b: value & 0xff }
}

function clampOpacity(opacity: number): number {
  if (!Number.isFinite(opacity)) {
    return 1
  }
  return Math.max(0.1, Math.min(1, opacity))
}

/**
 * Effective size factor: size 24 fills the frame, size 8 draws at a third.
 * Shapes are scaled around their hotspot so it stays put.
 */
function sizeFactor(size: number): number {
  if (!Number.isFinite(size)) {
    return 1
  }
  return Math.max(8, Math.min(24, size)) / 24
}

/** Even-odd scanline fill; pixel centres are sampled so fills stay crisp. */
function fillPolygon(
  width: number,
  height: number,
  points: ReadonlyArray<readonly [number, number]>
): Uint8Array {
  const mask = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    const sy = y + 0.5
    const crossings: number[] = []
    for (let i = 0; i < points.length; i++) {
      const current = points[i]
      const next = points[(i + 1) % points.length]
      if (!current || !next) {
        continue
      }
      const [x0, y0] = current
      const [x1, y1] = next
      if (y0 === y1) {
        continue
      }
      if ((sy >= y0 && sy < y1) || (sy >= y1 && sy < y0)) {
        crossings.push(x0 + ((sy - y0) / (y1 - y0)) * (x1 - x0))
      }
    }
    crossings.sort((a, b) => a - b)
    for (let i = 0; i + 1 < crossings.length; i += 2) {
      const start = crossings[i]
      const end = crossings[i + 1]
      if (start === undefined || end === undefined) {
        continue
      }
      const from = Math.max(0, Math.ceil(start - 0.5))
      const to = Math.min(width - 1, Math.ceil(end - 0.5) - 1)
      for (let x = from; x <= to; x++) {
        mask[y * width + x] = 1
      }
    }
  }
  return mask
}

function distanceToSegment(
  px: number,
  py: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): number {
  const dx = x1 - x0
  const dy = y1 - y0
  const lengthSquared = dx * dx + dy * dy
  let t = lengthSquared === 0 ? 0 : ((px - x0) * dx + (py - y0) * dy) / lengthSquared
  t = Math.max(0, Math.min(1, t))
  return Math.hypot(px - (x0 + t * dx), py - (y0 + t * dy))
}

/** Paint every pixel whose centre lies within `radius` of the segment. */
function strokeSegment(
  buffer: Buffer,
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  radius: number,
  color: Rgb
): void {
  const minX = Math.max(0, Math.floor(Math.min(x0, x1) - radius - 1))
  const maxX = Math.min(width - 1, Math.ceil(Math.max(x0, x1) + radius + 1))
  const minY = Math.max(0, Math.floor(Math.min(y0, y1) - radius - 1))
  const maxY = Math.min(height - 1, Math.ceil(Math.max(y0, y1) + radius + 1))
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      if (distanceToSegment(x + 0.5, y + 0.5, x0, y0, x1, y1) <= radius) {
        const o = (y * width + x) * 4
        buffer[o] = color.r
        buffer[o + 1] = color.g
        buffer[o + 2] = color.b
        buffer[o + 3] = 255
      }
    }
  }
}

function paintMask(buffer: Buffer, mask: Uint8Array, color: Rgb): void {
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) {
      continue
    }
    const o = i * 4
    buffer[o] = color.r
    buffer[o + 1] = color.g
    buffer[o + 2] = color.b
    buffer[o + 3] = 255
  }
}

function applyOpacity(buffer: Buffer, opacity: number): void {
  const alpha = Math.round(255 * clampOpacity(opacity))
  for (let o = 3; o < buffer.length; o += 4) {
    if ((buffer[o] ?? 0) > 0) {
      buffer[o] = alpha
    }
  }
}

function renderPixelFrame(appearance: CursorAppearance, frameSize: number): Buffer {
  const width = frameSize
  const height = frameSize
  const buffer = Buffer.alloc(width * height * 4)
  const color = parseHexColor(appearance.color)
  // The arrow design box is 16 wide × 18 tall; anchoring the tip (design
  // point 2,1) at the frame origin gives a standard (0,0) hotspot. size is
  // effective: the whole shape scales around that hotspot.
  const scale = (frameSize / 16) * sizeFactor(appearance.size)
  const points: Array<[number, number]> = PIXEL_POLYGON.map(([x, y]) => [
    (x - 2) * scale,
    (y - 1) * scale
  ])

  const mask = fillPolygon(width, height, points)
  paintMask(buffer, mask, color)

  // Black outline straddling the polygon edge (mirrors stroke-width 1).
  const radius = Math.max(0.5, scale / 2)
  for (let i = 0; i < points.length; i++) {
    const current = points[i]
    const next = points[(i + 1) % points.length]
    if (!current || !next) {
      continue
    }
    const [x0, y0] = current
    const [x1, y1] = next
    strokeSegment(buffer, width, height, x0, y0, x1, y1, radius, BLACK)
  }

  applyOpacity(buffer, appearance.opacity)
  return buffer
}

function renderCrosshairFrame(appearance: CursorAppearance, frameSize: number): Buffer {
  const width = frameSize
  const height = frameSize
  const buffer = Buffer.alloc(width * height * 4)
  const color = parseHexColor(appearance.color)
  // Extents scale around the centre hotspot: reach is how far each arm
  // extends from the centre, gap/thickness/dot follow the same factor.
  const factor = sizeFactor(appearance.size)
  const center = frameSize / 2
  const reach = center * factor
  const gap = Math.max(
    1,
    Math.min(Math.round((frameSize / 8) * factor), Math.max(1, Math.floor(reach) - 1))
  )
  const thickness = Math.max(1, Math.round((frameSize / 16) * factor))
  const radius = thickness / 2
  const dotRadius = Math.max(1, (frameSize / 20) * factor)

  const segments: Array<[number, number, number, number]> = [
    [center - reach, center, center - gap, center],
    [center + gap, center, center + reach, center],
    [center, center - reach, center, center - gap],
    [center, center + gap, center, center + reach]
  ]
  for (const [x0, y0, x1, y1] of segments) {
    strokeSegment(buffer, width, height, x0, y0, x1, y1, radius, color)
  }

  // Centre dot (SVG draws a filled circle on top of the lines).
  const minX = Math.max(0, Math.floor(center - dotRadius - 1))
  const maxX = Math.min(width - 1, Math.ceil(center + dotRadius + 1))
  const minY = Math.max(0, Math.floor(center - dotRadius - 1))
  const maxY = Math.min(height - 1, Math.ceil(center + dotRadius + 1))
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      if (Math.hypot(x + 0.5 - center, y + 0.5 - center) <= dotRadius) {
        const o = (y * width + x) * 4
        buffer[o] = color.r
        buffer[o + 1] = color.g
        buffer[o + 2] = color.b
        buffer[o + 3] = 255
      }
    }
  }

  applyOpacity(buffer, appearance.opacity)
  return buffer
}

/** Raster one frame of a system-renderable style. */
export function renderCursorFrame(
  style: SystemRenderableStyle,
  appearance: CursorAppearance,
  frameSize: number
): CursorFileImage {
  if (frameSize < 1 || frameSize > 256) {
    throw new Error('Cursor frames must be between 1 and 256 pixels.')
  }
  const rgba =
    style === 'pixel'
      ? renderPixelFrame(appearance, frameSize)
      : renderCrosshairFrame(appearance, frameSize)

  let hotspotX: number
  let hotspotY: number
  if (style === 'pixel') {
    // Tip of the arrow sits at the frame origin.
    hotspotX = 0
    hotspotY = 0
  } else {
    hotspotX = Math.min(frameSize - 1, Math.round(frameSize / 2))
    hotspotY = Math.min(frameSize - 1, Math.round(frameSize / 2))
  }

  return {
    png: encodePngRgba(frameSize, frameSize, rgba),
    width: frameSize,
    height: frameSize,
    hotspotX,
    hotspotY
  }
}

/**
 * Stable cache key for a (style, colour, size, opacity) combination. Same
 * config → same filename, so regenerating is skipped on later launches.
 * Opacity is bucketed the same way the raster applies it (0–255 alpha).
 */
export function cursorCacheKey(style: SystemRenderableStyle, appearance: CursorAppearance): string {
  const payload = JSON.stringify({
    v: RASTER_VERSION,
    style,
    color: appearance.color.trim().toLowerCase(),
    size: Math.max(8, Math.min(24, Math.round(appearance.size))),
    opacity: Math.round(255 * clampOpacity(appearance.opacity))
  })
  return createHash('sha256').update(payload).digest('hex').slice(0, 16)
}

/** Build a complete Windows .cur (32/48/64px PNG frames) for a style. */
export function generateCursorFile(
  style: SystemRenderableStyle,
  appearance: CursorAppearance
): Buffer {
  const images = CURSOR_FRAME_SIZES.map((frameSize) =>
    renderCursorFrame(style, appearance, frameSize)
  )
  return buildCursorFile(images)
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/**
 * Sanity-check a cached .cur before trusting it: ICONDIR header (type 2)
 * plus a PNG signature on every image payload. Anything else (truncated,
 * wrong type, non-PNG data) is rejected so the caller regenerates.
 */
export function validateCursorFile(buffer: Buffer): boolean {
  try {
    if (buffer.length < 6 + 16) {
      return false
    }
    if (buffer.readUInt16LE(0) !== 0 || buffer.readUInt16LE(2) !== 2) {
      return false
    }
    const count = buffer.readUInt16LE(4)
    if (count < 1) {
      return false
    }
    const headerSize = 6 + count * 16
    if (buffer.length < headerSize) {
      return false
    }
    for (let i = 0; i < count; i++) {
      const entry = 6 + i * 16
      const byteCount = buffer.readUInt32LE(entry + 8)
      const offset = buffer.readUInt32LE(entry + 12)
      if (byteCount < 8 || offset < headerSize || offset + byteCount > buffer.length) {
        return false
      }
      if (!buffer.subarray(offset, offset + 8).equals(PNG_SIGNATURE)) {
        return false
      }
    }
    return true
  } catch {
    return false
  }
}
