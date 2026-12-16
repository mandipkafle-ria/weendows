import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { inflateSync } from 'node:zlib'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildCursorFile, type CursorFileImage } from '../../src/main/native/cursor-file'
import {
  CURSOR_FRAME_SIZES,
  cursorCacheKey,
  generateCursorFile
} from '../../src/main/native/cursor-raster'
import { SystemCursorService, type SystemCursorBackend } from '../../src/main/native/system-cursor'
import { SYSTEM_CURSOR_STYLES } from '../../src/shared/types'

const tempDirs: string[] = []

async function makeCursorDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'Weendows-cursors-'))
  tempDirs.push(dir)
  await writeFile(join(dir, 'pixel.cur'), 'pixel')
  return dir
}

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function image(overrides: Partial<CursorFileImage> = {}): CursorFileImage {
  return {
    png: Buffer.from('png'),
    width: 32,
    height: 32,
    hotspotX: 3,
    hotspotY: 2,
    ...overrides
  }
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('buildCursorFile', () => {
  it('writes a multi-image Windows cursor file', () => {
    const first = image()
    const second = image({
      png: Buffer.from('second-image'),
      width: 256,
      height: 256,
      hotspotX: 10,
      hotspotY: 12
    })

    const cursor = buildCursorFile([first, second])

    expect(cursor.readUInt16LE(0)).toBe(0)
    expect(cursor.readUInt16LE(2)).toBe(2)
    expect(cursor.readUInt16LE(4)).toBe(2)
    expect(cursor[6]).toBe(32)
    expect(cursor[7]).toBe(32)
    expect(cursor.readUInt16LE(10)).toBe(3)
    expect(cursor.readUInt16LE(12)).toBe(2)
    expect(cursor.readUInt32LE(14)).toBe(first.png.length)
    expect(cursor.readUInt32LE(18)).toBe(38)
    expect(cursor[22]).toBe(0)
    expect(cursor[23]).toBe(0)
    expect(cursor.readUInt16LE(26)).toBe(10)
    expect(cursor.readUInt16LE(28)).toBe(12)
    expect(cursor.readUInt32LE(30)).toBe(second.png.length)
    expect(cursor.readUInt32LE(34)).toBe(38 + first.png.length)
    expect(cursor.subarray(38, 41).toString()).toBe('png')
    expect(cursor.subarray(41).toString()).toBe('second-image')
  })

  it('rejects invalid images', () => {
    expect(() => buildCursorFile([])).toThrow('needs between 1 and 65535 images')
    expect(() => buildCursorFile([image({ width: 0 })])).toThrow('between 1 and 256 pixels')
    expect(() => buildCursorFile([image({ hotspotX: 32 })])).toThrow('hotspots must be inside')
    expect(() => buildCursorFile([image({ png: Buffer.alloc(0) })])).toThrow('cannot be empty')
  })
})

describe('SystemCursorService', () => {
  it('applies, deduplicates, and restores cursor packs', async () => {
    const cursorDir = await makeCursorDir()
    const replace = vi.fn()
    const restore = vi.fn()
    const backend: SystemCursorBackend = { replace, restore }
    const service = new SystemCursorService({ cursorDir, backend })

    service.apply('pixel')
    service.apply('pixel')
    service.restore()
    service.restore()
    service.apply('pixel')
    service.apply('system')

    expect(replace.mock.calls.map(([file]) => basename(file))).toEqual(['pixel.cur', 'pixel.cur'])
    expect(restore).toHaveBeenCalledTimes(2)
  })

  it('syncs the enabled state', async () => {
    const cursorDir = await makeCursorDir()
    const backend: SystemCursorBackend = { replace: vi.fn(), restore: vi.fn() }
    const service = new SystemCursorService({ cursorDir, backend })

    service.sync('pixel', false)
    expect(backend.replace).not.toHaveBeenCalled()

    service.sync('pixel', true)
    expect(backend.replace).toHaveBeenCalledTimes(1)

    service.sync('pixel', false)
    expect(backend.restore).toHaveBeenCalledTimes(1)
  })

  it('rejects missing files and unavailable backends', async () => {
    const cursorDir = await makeCursorDir()
    const service = new SystemCursorService({
      cursorDir,
      backend: { replace: vi.fn(), restore: vi.fn() }
    })

    await rm(join(cursorDir, 'pixel.cur'))

    expect(() => service.apply('pixel')).toThrow('pixel cursor file is missing')

    const unavailable = new SystemCursorService({ cursorDir, backend: null })
    expect(() => unavailable.apply('pixel')).toThrow('unavailable')
  })
})

describe('generated system-wide cursor files', () => {
  const appearance = { color: '#ff7a45', size: 12, opacity: 0.8 }
  const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

  it.each(['pixel', 'crosshair'] as const)(
    'parses %s .cur as type 2 with 3 frames and in-bounds hotspots',
    (style) => {
      const cursor = generateCursorFile(style, appearance)

      // ICONDIR: reserved 0, type 2 (cursor), image count.
      expect(cursor.readUInt16LE(0)).toBe(0)
      expect(cursor.readUInt16LE(2)).toBe(2)
      expect(cursor.readUInt16LE(4)).toBe(CURSOR_FRAME_SIZES.length)

      let offset = 6 + CURSOR_FRAME_SIZES.length * 16
      CURSOR_FRAME_SIZES.forEach((frameSize, index) => {
        const entry = 6 + index * 16
        const width = cursor.readUInt8(entry) === 0 ? 256 : cursor.readUInt8(entry)
        const height = cursor.readUInt8(entry + 1) === 0 ? 256 : cursor.readUInt8(entry + 1)
        expect(width).toBe(frameSize)
        expect(height).toBe(frameSize)

        const hotspotX = cursor.readUInt16LE(entry + 4)
        const hotspotY = cursor.readUInt16LE(entry + 6)
        expect(hotspotX).toBeGreaterThanOrEqual(0)
        expect(hotspotX).toBeLessThan(width)
        expect(hotspotY).toBeGreaterThanOrEqual(0)
        expect(hotspotY).toBeLessThan(height)

        const byteCount = cursor.readUInt32LE(entry + 8)
        const dataOffset = cursor.readUInt32LE(entry + 12)
        expect(dataOffset).toBe(offset)
        expect(byteCount).toBeGreaterThan(8)
        expect(cursor.subarray(dataOffset, dataOffset + 8)).toEqual(PNG_SIGNATURE)
        offset += byteCount
      })
      expect(offset).toBe(cursor.length)
    }
  )

  it('is deterministic for the same configuration', () => {
    expect(cursorCacheKey('pixel', appearance)).toBe(
      cursorCacheKey('pixel', { ...appearance, color: '#FF7A45' })
    )
    expect(cursorCacheKey('pixel', appearance)).not.toBe(
      cursorCacheKey('pixel', { ...appearance, color: '#000000' })
    )
    expect(cursorCacheKey('pixel', appearance)).not.toBe(cursorCacheKey('crosshair', appearance))
    expect(
      generateCursorFile('pixel', appearance).equals(generateCursorFile('pixel', { ...appearance }))
    ).toBe(true)
  })

  it('treats crosshair as a system-wide capable style', () => {
    expect(SYSTEM_CURSOR_STYLES as readonly string[]).toContain('crosshair')
    expect(SYSTEM_CURSOR_STYLES as readonly string[]).toContain('pixel')
  })
})

describe('SystemCursorService generated files', () => {
  const white = { color: '#ffffff', size: 12, opacity: 1 }

  it('generates, caches and deduplicates appearance-specific .cur files', async () => {
    const cursorDir = await makeCursorDir()
    const generatedDir = await makeTempDir('Weendows-cursor-cache-')
    const replace = vi.fn()
    const restore = vi.fn()
    const backend: SystemCursorBackend = { replace, restore }
    const service = new SystemCursorService({ cursorDir, generatedDir, backend })

    service.apply('pixel', white)
    expect(replace).toHaveBeenCalledTimes(1)
    const firstFile = replace.mock.calls[0]?.[0] as string
    expect(firstFile.startsWith(generatedDir)).toBe(true)
    expect(existsSync(firstFile)).toBe(true)

    // Same config → same cached file, no second Windows apply.
    service.apply('pixel', white)
    expect(replace).toHaveBeenCalledTimes(1)

    // Different colour → different hash file → re-applied.
    service.apply('pixel', { ...white, color: '#000000' })
    expect(replace).toHaveBeenCalledTimes(2)
    const secondFile = replace.mock.calls[1]?.[0] as string
    expect(secondFile).not.toBe(firstFile)
    expect(existsSync(secondFile)).toBe(true)

    // Crosshair needs no bundled pack when generation is available.
    service.apply('crosshair', white)
    expect(replace).toHaveBeenCalledTimes(3)
    const crosshairFile = replace.mock.calls[2]?.[0] as string
    expect(existsSync(crosshairFile)).toBe(true)
    expect(readFileSync(crosshairFile).readUInt16LE(2)).toBe(2)

    service.restore()
    expect(restore).toHaveBeenCalledTimes(1)
  })

  it('falls back to the bundled pack when no appearance is given', async () => {
    const cursorDir = await makeCursorDir()
    const generatedDir = await makeTempDir('Weendows-cursor-cache-')
    const replace = vi.fn()
    const service = new SystemCursorService({
      cursorDir,
      generatedDir,
      backend: { replace, restore: vi.fn() }
    })

    service.apply('pixel')
    expect(replace).toHaveBeenCalledTimes(1)
    expect(basename(replace.mock.calls[0]?.[0] as string)).toBe('pixel.cur')
    expect(readdirSync(generatedDir)).toEqual([])
  })
})

describe('generated .cur PNG integrity', () => {
  const appearance = { color: '#ff7a45', size: 12, opacity: 0.8 }
  const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

  // Table-driven CRC32 (PNG chunk checksums), same polynomial as zlib.
  const CRC_TABLE = (() => {
    const table = new Uint32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) {
        c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      }
      table[n] = c >>> 0
    }
    return table
  })()

  function crc32(data: Buffer): number {
    let crc = 0xffffffff
    for (const byte of data) {
      crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8)
    }
    return (crc ^ 0xffffffff) >>> 0
  }

  /** Extract one frame's PNG from the .cur, verifying every chunk CRC. */
  function parseFramePng(
    cursor: Buffer,
    frameIndex: number
  ): { width: number; height: number; raw: Buffer } {
    const entry = 6 + frameIndex * 16
    const byteCount = cursor.readUInt32LE(entry + 8)
    const offset = cursor.readUInt32LE(entry + 12)
    const png = cursor.subarray(offset, offset + byteCount)

    expect(png.subarray(0, 8)).toEqual(PNG_SIGNATURE)
    const width = png.readUInt32BE(16)
    const height = png.readUInt32BE(20)

    const idatParts: Buffer[] = []
    let pos = 8
    let sawIend = false
    while (pos + 12 <= png.length) {
      const length = png.readUInt32BE(pos)
      const type = png.subarray(pos + 4, pos + 8)
      const data = png.subarray(pos + 8, pos + 8 + length)
      const storedCrc = png.readUInt32BE(pos + 8 + length)
      // Recompute the chunk CRC instead of trusting the stored one.
      expect(crc32(Buffer.concat([type, data]))).toBe(storedCrc)
      const typeName = type.toString('latin1')
      if (typeName === 'IDAT') {
        idatParts.push(data)
      }
      pos += 12 + length
      if (typeName === 'IEND') {
        sawIend = true
        break
      }
    }
    expect(sawIend).toBe(true)

    return { width, height, raw: inflateSync(Buffer.concat(idatParts)) }
  }

  function pixelAt(raw: Buffer, stride: number, x: number, y: number): number[] {
    const base = y * stride + 1 + x * 4
    return [
      raw.readUInt8(base),
      raw.readUInt8(base + 1),
      raw.readUInt8(base + 2),
      raw.readUInt8(base + 3)
    ]
  }

  it('writes filter-0 scanlines of the exact expected length', () => {
    const cursor = generateCursorFile('pixel', appearance)

    CURSOR_FRAME_SIZES.forEach((frameSize, index) => {
      const { width, height, raw } = parseFramePng(cursor, index)
      expect(width).toBe(frameSize)
      expect(height).toBe(frameSize)
      expect(raw.length).toBe(height * (1 + width * 4))
      for (let y = 0; y < height; y++) {
        expect(raw.readUInt8(y * (1 + width * 4))).toBe(0)
      }
    })
  })

  it('paints the configured colour at the clamped opacity and leaves the rest transparent', () => {
    const cursor = generateCursorFile('pixel', appearance)
    const { width, raw } = parseFramePng(cursor, 0)
    const stride = 1 + width * 4

    // Interior of the arrow at size 12 (scale 1), away from the black outline:
    // #ff7a45 with alpha round(255 * 0.8) = 204.
    expect(pixelAt(raw, stride, 1, 1)).toEqual([255, 122, 69, 204])
    // Far corner is outside the shape: fully transparent.
    expect(pixelAt(raw, stride, width - 1, width - 1)).toEqual([0, 0, 0, 0])
  })

  it('paints the crosshair centre dot with the configured colour', () => {
    const cursor = generateCursorFile('crosshair', appearance)
    const { width, raw } = parseFramePng(cursor, 0)
    const stride = 1 + width * 4

    // Centre of the 32px frame is the dot: same colour, alpha 204.
    expect(pixelAt(raw, stride, 16, 16)).toEqual([255, 122, 69, 204])
    // A corner far outside the arms/dot stays transparent.
    expect(pixelAt(raw, stride, 0, width - 1)).toEqual([0, 0, 0, 0])
  })

  it('bakes size into the raster so different sizes produce different files', () => {
    const small = generateCursorFile('pixel', { ...appearance, size: 8 })
    const large = generateCursorFile('pixel', { ...appearance, size: 24 })
    expect(small.equals(large)).toBe(false)
    expect(cursorCacheKey('pixel', { ...appearance, size: 8 })).not.toBe(
      cursorCacheKey('pixel', { ...appearance, size: 24 })
    )
  })
})
