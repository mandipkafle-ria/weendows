import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Menu } from 'electron'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  BrowserWindow: class {},
  Menu: { buildFromTemplate: vi.fn(() => ({ popup: vi.fn() })) },
  screen: {
    on: vi.fn(),
    removeListener: vi.fn(),
    getPrimaryDisplay: () => ({
      bounds: { x: 0, y: 0, width: 1920, height: 1080 },
      workArea: { x: 0, y: 0, width: 1920, height: 1040 }
    })
  }
}))

vi.mock('../../src/main/native/system-taskbar', () => ({
  isSystemTaskbarHidden: () => false,
  setSystemTaskbarHidden: () => ({ error: null })
}))

vi.mock('../../src/main/services/logger', () => ({
  default: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))

import { TaskbarService } from '../../src/main/services/taskbar'
import {
  taskbarBoundsFor,
  taskbarOverflowRect,
  type TaskbarDisplayLike
} from '../../src/main/windows/taskbar-bounds'
import { taskbarSettingsFileSchema, taskbarSettingsPatchSchema } from '../../src/shared/schemas'
import type { AppEntry, AppBundleSummary, TaskbarItemRef } from '../../src/shared/types'

const display: TaskbarDisplayLike = {
  bounds: { x: 0, y: 0, width: 1920, height: 1080 },
  workArea: { x: 0, y: 0, width: 1920, height: 1040 }
}

describe('taskbar bounds', () => {
  it('sits above the Windows taskbar in overlay mode', () => {
    expect(taskbarBoundsFor(display, { mode: 'overlay', position: 'bottom', height: 48 })).toEqual({
      x: 0,
      y: 992,
      width: 1920,
      height: 48
    })
  })

  it('uses the full display when replacing the Windows taskbar', () => {
    expect(taskbarBoundsFor(display, { mode: 'replace', position: 'bottom', height: 56 })).toEqual({
      x: 0,
      y: 1024,
      width: 1920,
      height: 56
    })
  })

  it('supports a top position and clamps the height', () => {
    expect(taskbarBoundsFor(display, { mode: 'overlay', position: 'top', height: 200 })).toEqual({
      x: 0,
      y: 0,
      width: 1920,
      height: 72
    })
  })

  it('keeps margin 0 byte-identical to the legacy rect', () => {
    for (const mode of ['overlay', 'replace'] as const) {
      for (const position of ['top', 'bottom'] as const) {
        for (const height of [36, 48, 72]) {
          const withoutMargin = taskbarBoundsFor(display, { mode, position, height })
          const withZeroMargin = taskbarBoundsFor(display, { mode, position, height, margin: 0 })
          expect(withZeroMargin).toEqual(withoutMargin)
        }
      }
    }
  })

  it('insets the width and the anchored edge by the margin', () => {
    // overlay → workArea (y 0, height 1040); replace → bounds (height 1080)
    expect(
      taskbarBoundsFor(display, { mode: 'overlay', position: 'bottom', height: 48, margin: 16 })
    ).toEqual({ x: 16, y: 976, width: 1888, height: 48 })
    expect(
      taskbarBoundsFor(display, { mode: 'overlay', position: 'top', height: 48, margin: 16 })
    ).toEqual({ x: 16, y: 16, width: 1888, height: 48 })
    expect(
      taskbarBoundsFor(display, { mode: 'replace', position: 'bottom', height: 56, margin: 16 })
    ).toEqual({ x: 16, y: 1008, width: 1888, height: 56 })
    expect(
      taskbarBoundsFor(display, { mode: 'replace', position: 'top', height: 56, margin: 16 })
    ).toEqual({ x: 16, y: 16, width: 1888, height: 56 })
  })

  it('clamps out-of-range margins instead of exploding the rect', () => {
    const high = taskbarBoundsFor(display, {
      mode: 'overlay',
      position: 'bottom',
      height: 48,
      margin: 999
    })
    expect(high).toEqual({ x: 32, y: 960, width: 1856, height: 48 })
    const negative = taskbarBoundsFor(display, {
      mode: 'overlay',
      position: 'bottom',
      height: 48,
      margin: -5
    })
    expect(negative).toEqual(
      taskbarBoundsFor(display, { mode: 'overlay', position: 'bottom', height: 48 })
    )
  })
})

describe('taskbar overflow rect', () => {
  const bar = { x: 16, y: 976, width: 1888, height: 48 }

  it('grows a bottom bar upward so its screen-edge offset is kept', () => {
    expect(taskbarOverflowRect(bar, 'bottom', 120)).toEqual({
      x: 16,
      y: 856,
      width: 1888,
      height: 168
    })
  })

  it('grows a top bar downward', () => {
    const topBar = { x: 16, y: 16, width: 1888, height: 48 }
    expect(taskbarOverflowRect(topBar, 'top', 120)).toEqual({
      x: 16,
      y: 16,
      width: 1888,
      height: 168
    })
  })

  it('returns the same rect for a collapsed tray', () => {
    expect(taskbarOverflowRect(bar, 'bottom', 0)).toEqual(bar)
    expect(taskbarOverflowRect(bar, 'top', -30)).toEqual(bar)
  })
})

describe('taskbar settings schema', () => {
  it('fills in defaults for a new settings file', () => {
    const parsed = taskbarSettingsFileSchema.parse({ schema: 1 })
    expect(parsed).toMatchObject({
      enabled: false,
      mode: 'overlay',
      position: 'bottom',
      theme: 'dark',
      height: 48,
      items: [],
      alignment: 'left',
      iconSize: 23,
      showLabels: false,
      blurIntensity: 20,
      cornerRadius: 0,
      margin: 0,
      customColor: null
    })
  })

  it('fills Phase 2 defaults into a legacy file without the new keys', () => {
    const legacy = {
      schema: 1,
      enabled: true,
      mode: 'replace',
      position: 'top',
      theme: 'glass',
      opacity: 0.7,
      height: 56,
      showClock: false,
      showSettingsButton: false,
      items: [{ type: 'app', appId: 'app-1' }]
    }
    const parsed = taskbarSettingsFileSchema.parse(legacy)
    expect(parsed).toMatchObject({
      enabled: true,
      mode: 'replace',
      position: 'top',
      theme: 'glass',
      opacity: 0.7,
      height: 56,
      showClock: false,
      showSettingsButton: false,
      items: [{ type: 'app', appId: 'app-1' }],
      alignment: 'left',
      iconSize: 23,
      showLabels: false,
      blurIntensity: 20,
      cornerRadius: 0,
      margin: 0,
      customColor: null
    })
  })

  it('rejects invalid modes and oversized pin lists', () => {
    expect(() => taskbarSettingsFileSchema.parse({ schema: 1, mode: 'windowed' })).toThrow()
    expect(() =>
      taskbarSettingsFileSchema.parse({
        schema: 1,
        items: Array.from({ length: 33 }, (_value, index) => ({
          type: 'app',
          appId: `app-${index}`
        }))
      })
    ).toThrow()
  })

  it('rejects out-of-range Phase 2 numbers', () => {
    expect(() => taskbarSettingsFileSchema.parse({ schema: 1, iconSize: 19 })).toThrow()
    expect(() => taskbarSettingsFileSchema.parse({ schema: 1, iconSize: 33 })).toThrow()
    expect(() => taskbarSettingsFileSchema.parse({ schema: 1, blurIntensity: 41 })).toThrow()
    expect(() => taskbarSettingsFileSchema.parse({ schema: 1, cornerRadius: 25 })).toThrow()
    expect(() => taskbarSettingsFileSchema.parse({ schema: 1, margin: 33 })).toThrow()
    expect(taskbarSettingsFileSchema.parse({ schema: 1, iconSize: 20 }).iconSize).toBe(20)
    expect(taskbarSettingsFileSchema.parse({ schema: 1, iconSize: 32 }).iconSize).toBe(32)
    expect(taskbarSettingsFileSchema.parse({ schema: 1, blurIntensity: 0 }).blurIntensity).toBe(0)
    expect(taskbarSettingsFileSchema.parse({ schema: 1, margin: 32 }).margin).toBe(32)
  })

  it('validates customColor as hex or null', () => {
    expect(taskbarSettingsFileSchema.parse({ schema: 1, customColor: '#ff7a45' }).customColor).toBe(
      '#ff7a45'
    )
    // The settings Clear button sends an explicit null through the patch path.
    expect(taskbarSettingsPatchSchema.parse({ customColor: null }).customColor).toBeNull()
    expect(taskbarSettingsFileSchema.parse({ schema: 1, customColor: null }).customColor).toBeNull()
    expect(() => taskbarSettingsFileSchema.parse({ schema: 1, customColor: 'red' })).toThrow()
    expect(() => taskbarSettingsFileSchema.parse({ schema: 1, customColor: '#12345' })).toThrow()
    expect(() => taskbarSettingsFileSchema.parse({ schema: 1, customColor: 42 })).toThrow()
  })

  it('rejects unknown alignments', () => {
    expect(() => taskbarSettingsFileSchema.parse({ schema: 1, alignment: 'middle' })).toThrow()
    expect(taskbarSettingsFileSchema.parse({ schema: 1, alignment: 'right' }).alignment).toBe(
      'right'
    )
    expect(() => taskbarSettingsPatchSchema.parse({ alignment: 'middle' })).toThrow()
    expect(() => taskbarSettingsPatchSchema.parse({ iconSize: 40 })).toThrow()
    expect(() => taskbarSettingsPatchSchema.parse({ margin: -1 })).toThrow()
    expect(taskbarSettingsPatchSchema.parse({ showLabels: true })).toEqual({ showLabels: true })
  })
})

describe('taskbar service settings persistence', () => {
  it('loads legacy files with defaults and persists Phase 2 fields', async () => {
    const root = await mkdtemp(join(tmpdir(), 'Weendows-taskbar-'))
    const file = join(root, 'taskbar.json')
    try {
      await writeFile(
        file,
        JSON.stringify({
          schema: 1,
          enabled: false,
          mode: 'overlay',
          position: 'bottom',
          theme: 'dark',
          opacity: 0.86,
          height: 48,
          showClock: true,
          showSettingsButton: true,
          items: []
        }),
        'utf8'
      )
      const service = new TaskbarService({
        file,
        scanner: { list: () => [] },
        appGrid: { listBundles: () => [] },
        launcher: { launch: async () => false },
        popover: { open: async () => undefined }
      })
      await service.load()
      expect(service.getSettings()).toMatchObject({
        alignment: 'left',
        iconSize: 23,
        showLabels: false,
        blurIntensity: 20,
        cornerRadius: 0,
        margin: 0,
        customColor: null
      })

      service.update({
        alignment: 'center',
        iconSize: 30,
        showLabels: true,
        blurIntensity: 35,
        cornerRadius: 12,
        margin: 8,
        customColor: '#ff7a45'
      })
      await service.flush()

      expect(service.getSettings()).toMatchObject({
        alignment: 'center',
        iconSize: 30,
        showLabels: true,
        blurIntensity: 35,
        cornerRadius: 12,
        margin: 8,
        customColor: '#ff7a45'
      })
      const onDisk = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>
      expect(onDisk).toMatchObject({
        alignment: 'center',
        iconSize: 30,
        showLabels: true,
        blurIntensity: 35,
        cornerRadius: 12,
        margin: 8,
        customColor: '#ff7a45',
        enabled: false
      })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

/** Minimal AppEntry so scanner/bundle fixtures satisfy the shared types. */
function appEntry(id: string, name: string): AppEntry {
  return { id, name, kind: 'lnk', hidden: false, iconUrl: null }
}

/**
 * Stand-in for the taskbar BrowserWindow: showItemMenu only needs
 * isDestroyed/getBounds/webContents, updateBounds only setBounds.
 */
function attachFakeWindow(service: TaskbarService): {
  setBounds: ReturnType<typeof vi.fn>
  destroy: ReturnType<typeof vi.fn>
} {
  const setBounds = vi.fn()
  const destroy = vi.fn()
  const fake = {
    isDestroyed: () => false,
    getBounds: () => ({ x: 0, y: 992, width: 1920, height: 48 }),
    setBounds,
    destroy,
    webContents: { send: vi.fn() }
  }
  ;(service as unknown as { window: typeof fake }).window = fake
  return { setBounds, destroy }
}

async function createHarness(
  options: {
    items?: TaskbarItemRef[]
    apps?: AppEntry[]
    bundles?: AppBundleSummary[]
  } = {}
): Promise<{
  service: TaskbarService
  root: string
  launch: ReturnType<typeof vi.fn>
  popoverOpen: ReturnType<typeof vi.fn>
}> {
  const root = await mkdtemp(join(tmpdir(), 'Weendows-taskbar-service-'))
  const file = join(root, 'taskbar.json')
  await writeFile(
    file,
    JSON.stringify({
      schema: 1,
      enabled: false,
      mode: 'overlay',
      position: 'bottom',
      theme: 'dark',
      opacity: 0.86,
      height: 48,
      showClock: true,
      showSettingsButton: true,
      items: options.items ?? []
    }),
    'utf8'
  )
  const launch = vi.fn(async () => true)
  const popoverOpen = vi.fn(async () => undefined)
  const service = new TaskbarService({
    file,
    scanner: { list: () => options.apps ?? [] },
    appGrid: { listBundles: () => options.bundles ?? [] },
    launcher: { launch },
    popover: { open: popoverOpen }
  })
  await service.load()
  return { service, root, launch, popoverOpen }
}

describe('taskbar overflow window sizing', () => {
  it('clamps the renderer-requested extra height', async () => {
    const { service, root } = await createHarness()
    try {
      const { setBounds } = attachFakeWindow(service)

      service.setOverflowExpanded(true, 100)
      expect(setBounds).toHaveBeenLastCalledWith({ x: 0, y: 892, width: 1920, height: 148 })

      // Negative collapses back to the bare bar instead of inverting the rect.
      service.setOverflowExpanded(true, -50)
      expect(setBounds).toHaveBeenLastCalledWith({ x: 0, y: 992, width: 1920, height: 48 })

      // Over the cap stops at OVERFLOW_MAX_EXTRA (320).
      service.setOverflowExpanded(true, 9999)
      expect(setBounds).toHaveBeenLastCalledWith({ x: 0, y: 672, width: 1920, height: 368 })

      // NaN degrades to collapsed; it must never reach setBounds.
      service.setOverflowExpanded(true, Number.NaN)
      expect(setBounds).toHaveBeenLastCalledWith({ x: 0, y: 992, width: 1920, height: 48 })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

describe('taskbar item context menu', () => {
  beforeEach(() => {
    vi.mocked(Menu.buildFromTemplate).mockClear()
  })

  function lastTemplate(): { label?: string; click?: () => void }[] {
    const calls = vi.mocked(Menu.buildFromTemplate).mock.calls
    return (calls[calls.length - 1]?.[0] ?? []) as { label?: string; click?: () => void }[]
  }

  it('ignores unknown ids without popping a menu or throwing', async () => {
    const { service, root } = await createHarness({ apps: [appEntry('app-1', 'Alpha')] })
    try {
      attachFakeWindow(service)
      expect(() => service.showItemMenu({ type: 'app', appId: 'ghost' })).not.toThrow()
      expect(() =>
        service.showItemMenu({ type: 'bundle', bundleId: 'missing-bundle' })
      ).not.toThrow()
      expect(Menu.buildFromTemplate).not.toHaveBeenCalled()
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('unpins exactly the clicked item through update()', async () => {
    const { service, root } = await createHarness({
      items: [
        { type: 'app', appId: 'app-1' },
        { type: 'app', appId: 'app-2' }
      ],
      apps: [appEntry('app-1', 'Alpha'), appEntry('app-2', 'Beta')]
    })
    try {
      attachFakeWindow(service)
      service.showItemMenu({ type: 'app', appId: 'app-1' })
      expect(Menu.buildFromTemplate).toHaveBeenCalledTimes(1)
      const unpin = lastTemplate().find((entry) => entry.label === 'Unpin from taskbar')
      expect(unpin?.click).toBeTypeOf('function')
      unpin?.click?.()
      expect(service.getSettings().items).toEqual([{ type: 'app', appId: 'app-2' }])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('launches the app through the launcher mock', async () => {
    const { service, root, launch } = await createHarness({
      items: [{ type: 'app', appId: 'app-1' }],
      apps: [appEntry('app-1', 'Alpha')]
    })
    try {
      attachFakeWindow(service)
      service.showItemMenu({ type: 'app', appId: 'app-1' })
      const launchEntry = lastTemplate().find((entry) => entry.label === 'Launch')
      launchEntry?.click?.()
      expect(launch).toHaveBeenCalledWith('app-1')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('opens folders from the renderer rect and falls back to the window rect', async () => {
    const bundle: AppBundleSummary = {
      id: 'bundle-1',
      gridId: 'grid-1',
      gridTitle: 'Stuff',
      name: 'Stuff',
      apps: [appEntry('app-1', 'Alpha')]
    }
    const { service, root, popoverOpen } = await createHarness({ bundles: [bundle] })
    try {
      attachFakeWindow(service)
      const rendererRect = { x: 120, y: 4, width: 40, height: 40 }

      service.showItemMenu({ type: 'bundle', bundleId: 'bundle-1' }, rendererRect)
      lastTemplate()
        .find((entry) => entry.label === 'Open folder')
        ?.click?.()
      expect(popoverOpen).toHaveBeenCalledWith(
        expect.objectContaining({ rect: { x: 120, y: 4, width: 40, height: 40 } })
      )

      // Invalid rect → whole-window fallback in window-local coordinates.
      service.showItemMenu(
        { type: 'bundle', bundleId: 'bundle-1' },
        { x: Number.NaN, y: 0, width: 40, height: 40 }
      )
      lastTemplate()
        .find((entry) => entry.label === 'Open folder')
        ?.click?.()
      expect(popoverOpen).toHaveBeenLastCalledWith(
        expect.objectContaining({ rect: { x: 0, y: 0, width: 1920, height: 48 } })
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
