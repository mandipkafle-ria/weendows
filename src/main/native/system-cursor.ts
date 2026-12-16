import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import koffi, { type LibraryHandle } from 'koffi'
import type { CursorStyle } from '../../shared/types'
import log from '../services/logger'
import {
  cursorCacheKey,
  generateCursorFile,
  validateCursorFile,
  type CursorAppearance
} from './cursor-raster'

const OCR_NORMAL = 32512
const SPI_SETCURSORS = 0x0057
const SPIF_SENDCHANGE = 0x0002

type Handle = number | bigint | null
type LoadCursorFromFileFunction = (file: string) => Handle
type SetSystemCursorFunction = (cursor: bigint, id: number) => number
type DestroyCursorFunction = (cursor: bigint) => number
type SystemParametersInfoFunction = (
  action: number,
  param: number,
  value: number,
  winIni: number
) => number

export interface SystemCursorBackend {
  replace(file: string): void
  restore(): void
}

export interface SystemCursorServiceOptions {
  /** Bundled fallback packs (resources/cursors). */
  cursorDir: string
  /**
   * userData/cache/cursors: generated <hash>.cur files built from the current
   * colour/size/opacity. When set, generated files win over the bundle.
   */
  generatedDir?: string | null
  backend?: SystemCursorBackend | null
}

function createWindowsBackend(): SystemCursorBackend | null {
  if (process.platform !== 'win32') {
    return null
  }

  try {
    const user32: LibraryHandle = koffi.load('user32.dll')
    const loadCursorFromFile = user32.func(
      'uintptr_t __stdcall LoadCursorFromFileW(str16 file)'
    ) as LoadCursorFromFileFunction
    const setSystemCursor = user32.func(
      'int __stdcall SetSystemCursor(uintptr_t cursor, uint32_t id)'
    ) as SetSystemCursorFunction
    const destroyCursor = user32.func(
      'int __stdcall DestroyCursor(uintptr_t cursor)'
    ) as DestroyCursorFunction
    const systemParametersInfo = user32.func(
      'int __stdcall SystemParametersInfoW(uint32_t action, uint32_t param, uintptr_t value, uint32_t winIni)'
    ) as SystemParametersInfoFunction

    return {
      replace(file: string): void {
        const loaded = loadCursorFromFile(file)
        if (loaded === null) {
          throw new Error('Windows could not load the cursor file.')
        }
        const cursor = BigInt(loaded)
        if (cursor === 0n) {
          throw new Error('Windows could not load the cursor file.')
        }
        if (!setSystemCursor(cursor, OCR_NORMAL)) {
          destroyCursor(cursor)
          throw new Error('Windows could not apply the cursor.')
        }
      },
      restore(): void {
        if (!systemParametersInfo(SPI_SETCURSORS, 0, 0, SPIF_SENDCHANGE)) {
          throw new Error('Windows could not restore the cursor scheme.')
        }
      }
    }
  } catch (error) {
    log.warn('System-wide cursor support could not be initialized', error)
    return null
  }
}

export class SystemCursorService {
  private readonly cursorDir: string
  private readonly generatedDir: string | null
  private readonly backend: SystemCursorBackend | null
  private appliedKey: string | null = null

  constructor(options: SystemCursorServiceOptions) {
    this.cursorDir = options.cursorDir
    this.generatedDir = options.generatedDir ?? null
    this.backend = options.backend === undefined ? createWindowsBackend() : options.backend
  }

  apply(style: CursorStyle, appearance?: CursorAppearance): void {
    if (style === 'system') {
      this.restore()
      return
    }
    if (!this.backend) {
      throw new Error('System-wide cursor packs are unavailable.')
    }

    const file = this.resolveFile(style, appearance)
    const key = `${style}@${file}`
    if (this.appliedKey === key) {
      return
    }
    this.backend.replace(file)
    this.appliedKey = key
    log.info('System-wide cursor applied', { style, file })
  }

  /**
   * Prefer a generated <hash>.cur built from the current appearance so the
   * Windows pointer follows colour/size/opacity; fall back to the bundled
   * pack when generation is impossible. Cached files are re-validated
   * (header + PNG signatures) before reuse and regenerated on mismatch.
   * Glow never reaches this path — it is an in-app effect only.
   */
  private resolveFile(
    style: Exclude<CursorStyle, 'system'>,
    appearance?: CursorAppearance
  ): string {
    if (appearance && this.generatedDir) {
      try {
        const key = cursorCacheKey(style, appearance)
        const file = join(this.generatedDir, `${key}.cur`)
        if (existsSync(file)) {
          try {
            if (validateCursorFile(readFileSync(file))) {
              return file
            }
            log.warn('Cached cursor file failed validation; regenerating', { file })
          } catch (error) {
            log.warn('Cached cursor file could not be read; regenerating', { file, error })
          }
        }
        mkdirSync(this.generatedDir, { recursive: true })
        const temp = `${file}.${process.pid}.tmp`
        try {
          writeFileSync(temp, generateCursorFile(style, appearance))
          renameSync(temp, file)
        } catch (error) {
          try {
            unlinkSync(temp)
          } catch {
            // Best-effort cleanup of the temp file; the real error follows.
          }
          throw error
        }
        return file
      } catch (error) {
        log.warn('Generated cursor could not be built; trying the bundled pack', error)
      }
    }

    const bundled = join(this.cursorDir, `${style}.cur`)
    if (existsSync(bundled)) {
      return bundled
    }
    throw new Error(`The ${style} cursor file is missing.`)
  }

  restore(): void {
    if (!this.appliedKey || !this.backend) {
      return
    }
    this.backend.restore()
    this.appliedKey = null
    log.info('System-wide cursor restored')
  }

  sync(style: CursorStyle, enabled: boolean, appearance?: CursorAppearance): void {
    if (!enabled) {
      this.restore()
      return
    }
    this.apply(style, appearance)
  }
}
