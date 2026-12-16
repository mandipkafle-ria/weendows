import { describe, expect, it } from 'vitest'
import { cursorImage, DEFAULT_CURSOR_CONFIG, type CursorImage } from '../../src/shared/cursor'
import type { CursorConfig } from '../../src/shared/types'

function config(overrides: Partial<CursorConfig> = {}): CursorConfig {
  return { ...DEFAULT_CURSOR_CONFIG, style: 'pixel', glowIntensity: 0, ...overrides }
}

function svgOf(image: CursorImage): string {
  return decodeURIComponent(image.url.replace(/^data:image\/svg\+xml,/, ''))
}

describe('cursorImage', () => {
  it('returns null for the system style', () => {
    expect(cursorImage(config({ style: 'system' }))).toBeNull()
  })

  it('produces different URLs for glow 0 versus glow 1', () => {
    const off = cursorImage(config({ glowIntensity: 0 }))
    const on = cursorImage(config({ glowIntensity: 1 }))
    expect(off).not.toBeNull()
    expect(on).not.toBeNull()
    expect(off?.url).not.toBe(on?.url)
    expect(svgOf(off as CursorImage)).not.toContain('cursor-glow')
    expect(svgOf(on as CursorImage)).toContain('cursor-glow')
    expect(svgOf(on as CursorImage)).toContain('feGaussianBlur')
  })

  it('keeps glow out of the URL when intensity is 0 for both shapes', () => {
    const pixel = cursorImage(config({ style: 'pixel', glowIntensity: 0 }))
    const crosshair = cursorImage(config({ style: 'crosshair', glowIntensity: 0 }))
    expect(svgOf(pixel as CursorImage)).not.toContain('cursor-glow')
    expect(svgOf(crosshair as CursorImage)).not.toContain('cursor-glow')
  })

  it('clamps size to 8-24 and opacity to 0.1-1', () => {
    expect(cursorImage(config({ size: 1 }))?.url).toBe(cursorImage(config({ size: 8 }))?.url)
    expect(cursorImage(config({ size: 99 }))?.url).toBe(cursorImage(config({ size: 24 }))?.url)
    expect(cursorImage(config({ opacity: 0 }))?.url).toBe(
      cursorImage(config({ opacity: 0.1 }))?.url
    )
    expect(cursorImage(config({ opacity: 5 }))?.url).toBe(cursorImage(config({ opacity: 1 }))?.url)
  })

  it('renders the pixel arrow and the crosshair shapes', () => {
    const pixel = svgOf(cursorImage(config({ style: 'pixel' })) as CursorImage)
    expect(pixel).toContain('M2 1h4v2h3v2h3v2h3v5h-4v2h3v3h-3v-2H7v-3H5V8H3V6H2z')
    expect(pixel).toContain('crispEdges')

    const crosshair = svgOf(cursorImage(config({ style: 'crosshair' })) as CursorImage)
    expect(crosshair).toContain('<circle')
    expect(crosshair).toContain('stroke-width')
    expect(crosshair).toContain(`M`)
  })

  it('clamps glow intensity to 0-1', () => {
    expect(cursorImage(config({ glowIntensity: -1 }))?.url).toBe(
      cursorImage(config({ glowIntensity: 0 }))?.url
    )
    expect(cursorImage(config({ glowIntensity: 2 }))?.url).toBe(
      cursorImage(config({ glowIntensity: 1 }))?.url
    )
  })

  it('keeps hotspots inside the rendered extent', () => {
    for (const style of ['pixel', 'crosshair'] as const) {
      const image = cursorImage(config({ style, size: 8 }))
      expect(image).not.toBeNull()
      const extent = 8 + 20
      expect(image?.hotspotX).toBeGreaterThanOrEqual(0)
      expect(image?.hotspotX).toBeLessThan(extent)
      expect(image?.hotspotY).toBeGreaterThanOrEqual(0)
      expect(image?.hotspotY).toBeLessThan(extent)
    }
  })
})
