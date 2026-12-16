import { app, nativeImage, nativeTheme, shell } from 'electron'
import { basename, join } from 'node:path'
import { BUILTIN_WIDGETS } from '../shared/builtins'
import { resolveTheme, resolveWidgetAppearance, resolveWidgetTheme } from '../shared/appearance'
import { APP_ID, LAYOUT_WRITE_DEBOUNCE_MS } from '../shared/constants'
import { IPC } from '../shared/ipc'
import {
  appGridFileSchema,
  appGroupsFileSchema,
  layoutFileSchema,
  wallpaperFileSchema
} from '../shared/schemas'
import type {
  AppEntry,
  AppGridFile,
  AppGroupsFile,
  LayoutFile,
  SafeModeReason,
  WallpaperFile
} from '../shared/types'
import { HotkeyService } from './hotkeys'
import { registerIpcHandlers } from './ipc'
import { resolveWallpaperStrategy } from './native/wallpaper-attach'
import { SystemCursorService } from './native/system-cursor'
import { parseAppFlags } from './lifecycle'
import {
  readCurrentWallpaperFit,
  readCurrentWallpaperPath,
  setWallpaper,
  setWallpaperPath
} from './native/wallpaper-native'
import { registerIconProtocol } from './protocol/icon-protocol'
import { registerWallpaperProtocol } from './protocol/wallpaper-protocol'
import { registerWidgetProtocol, registerWidgetScheme } from './protocol/widget-protocol'
import { AiConfigService } from './services/ai-config'
import { AiService } from './services/ai-service'
import { AppGridService } from './services/app-grid-service'
import { AppLauncher, launchScannedApp } from './services/app-launcher'
import { AppScanner } from './services/app-scanner'
import { AppSettingsService, cursorConfigFromSettings } from './services/app-settings'
import { getEditMode, onEditModeChanged, setEditMode, toggleEditMode } from './services/edit-mode'
import { SecretsService } from './services/secrets'
import { discoverSteamRoots } from './services/steam-scanner'
import log, { initLogger, logStartup } from './services/logger'
import { MediaService } from './services/media-service'
import { MetricsLogger } from './services/metrics-logger'
import { NetProxy } from './services/net-proxy'
import { NoticeService } from './services/notices'
import { resourcePath } from './services/resource-path'
import { StartupService } from './services/startup'
import { JsonStore } from './services/store'
import { SystemStatsSampler } from './services/system-stats'
import { TaskbarService } from './services/taskbar'
import { UpdaterService } from './services/updater'
import { defaultWallpaperFile, WallpaperService } from './services/wallpaper-service'
import { WallpaperLiveService } from './services/wallpaper-live'
import { WallpaperThumbnails } from './services/wallpaper-thumbnails'
import { WidgetApiService } from './services/widget-api'
import { WidgetLogService } from './services/widget-logs'
import { WidgetPreviewAppearanceService } from './services/widget-preview-appearance'
import { WidgetService } from './services/widget-service'
import { configureWidgetSession } from './services/widget-session'
import { WidgetStorageService } from './services/widget-storage'
import { createTray, type TrayController } from './tray'
import { LayoutService } from './windows/layout'
import { BundlePopoverService } from './windows/popover-window'
import {
  configureSettingsWindowSize,
  getSettingsWindow,
  onSettingsWindowClosed,
  showSettingsWindow
} from './windows/settings-window'

const flags = parseAppFlags(process.argv)
const hasLock = app.requestSingleInstanceLock()

let tray: TrayController | null = null
let layout: LayoutService | null = null
let widgetService: WidgetService | null = null
let systemStats: SystemStatsSampler | null = null
let mediaService: MediaService | null = null
let aiService: AiService | null = null
let appScanner: AppScanner | null = null
let appGrid: AppGridService | null = null
let popover: BundlePopoverService | null = null
let wallpaper: WallpaperService | null = null
let wallpaperLive: WallpaperLiveService | null = null
let appSettings: AppSettingsService | null = null
let taskbar: TaskbarService | null = null
let systemCursor: SystemCursorService | null = null
let startup: StartupService | null = null
let hotkeys: HotkeyService | null = null
let metricsLogger: MetricsLogger | null = null
let updater: UpdaterService | null = null
let effectiveSafe = flags.safe
let safeModeReason: SafeModeReason = flags.safe ? 'flag' : null
let shuttingDown = false
let quitPreparation: Promise<void> | null = null

registerWidgetScheme()

if (!hasLock) {
  app.quit()
} else {
  let shouldShowSettings = !flags.hidden

  app.setAppUserModelId(APP_ID)

  app.on('second-instance', () => {
    shouldShowSettings = true
    if (app.isReady()) {
      showSettingsWindow()
    }
  })

  app.on('window-all-closed', () => {
    log.debug('All windows closed; staying in the tray')
  })

  app.on('will-quit', () => {
    hotkeys?.stop()
  })

  const prepareToQuit = (): Promise<void> => {
    if (quitPreparation) {
      return quitPreparation
    }
    shuttingDown = true

    tray?.destroy()
    tray = null
    hotkeys?.stop()
    updater?.stop()
    metricsLogger?.stop()
    startup?.stop()
    systemStats?.stop()
    mediaService?.dispose()
    mediaService = null
    appScanner?.stop()
    popover?.close()
    void aiService?.cancel()
    layout?.stop()
    const taskbarService = taskbar
    taskbar = null
    taskbarService?.destroy()
    wallpaperLive?.stop()
    wallpaperLive = null
    wallpaper?.stop()
    try {
      systemCursor?.restore()
    } catch (error) {
      log.warn('Could not restore the Windows cursor', error)
    }

    quitPreparation = Promise.all([
      widgetService ? widgetService.flush() : Promise.resolve(),
      appGrid ? appGrid.flush() : Promise.resolve(),
      wallpaper ? wallpaper.flush() : Promise.resolve(),
      appSettings ? appSettings.flush() : Promise.resolve(),
      taskbarService ? taskbarService.flush() : Promise.resolve()
    ])
      .then(() => undefined)
      .catch((error: unknown) => {
        log.error('Failed to flush layout', error)
      })
    return quitPreparation
  }

  app.on('before-quit', (event) => {
    if (shuttingDown) {
      return
    }
    event.preventDefault()
    void prepareToQuit().finally(() => {
      app.quit()
    })
  })

  app
    .whenReady()
    .then(async () => {
      initLogger()
      logStartup(flags)

      process.on('uncaughtException', (error) => {
        log.error('Uncaught main-process exception', error)
      })
      process.on('unhandledRejection', (reason) => {
        log.error('Unhandled main-process rejection', reason)
      })
      app.on('render-process-gone', (_event, webContents, details) => {
        log.error('Renderer process gone', {
          id: webContents.id,
          url: webContents.getURL(),
          ...details
        })
      })
      app.on('child-process-gone', (_event, details) => {
        log.error('Child process gone', details)
      })

      const userDataDir = app.getPath('userData')
      const settingsService = new AppSettingsService(join(userDataDir, 'settings.json'))
      appSettings = settingsService
      await settingsService.load()

      const updaterService = new UpdaterService({
        enabled: () => settingsService.get().updates.check,
        onState: (state) => {
          const settings = getSettingsWindow()
          if (settings && !settings.isDestroyed()) {
            settings.webContents.send(IPC.updatesChanged, state)
          }
        }
      })
      updater = updaterService

      configureSettingsWindowSize(
        () => settingsService.get().window,
        (width, height) => settingsService.setWindowSize(width, height)
      )

      const cursorService = new SystemCursorService({
        cursorDir: resourcePath('cursors'),
        generatedDir: join(userDataDir, 'cache', 'cursors')
      })
      systemCursor = cursorService
      try {
        const cursorSettings = settingsService.get()
        cursorService.sync(cursorSettings.cursorStyle, cursorSettings.cursorSystemWide, {
          color: cursorSettings.cursorColor,
          size: cursorSettings.cursorSize,
          opacity: cursorSettings.cursorOpacity
        })
      } catch (error) {
        log.warn('Could not apply the Windows cursor on startup', error)
      }

      const startupService = new StartupService(join(userDataDir, 'startup.json'))
      startup = startupService
      const startupEvaluation = await startupService.begin(flags.safe)
      effectiveSafe = startupEvaluation.safe
      safeModeReason = startupEvaluation.reason
      if (startupEvaluation.reason === 'crashes') {
        shouldShowSettings = true
      }
      startupService.startCleanTimer()
      startupService.scheduleForcedCrash(effectiveSafe)

      const notices = new NoticeService()
      const widgetsDir = join(userDataDir, 'widgets')
      const wallpapersDir = join(userDataDir, 'wallpapers')
      const builtinsDir = resourcePath('builtin-widgets')
      const aiConfig = new AiConfigService(join(userDataDir, 'ai-settings.json'))
      const secrets = new SecretsService(join(userDataDir, 'secrets.json'))
      await Promise.all([aiConfig.load(), secrets.load()])
      const layoutStore = new JsonStore<LayoutFile>({
        file: join(app.getPath('userData'), 'layout.json'),
        schema: layoutFileSchema,
        defaults: () => ({ schema: 1, placements: [] }),
        debounceMs: LAYOUT_WRITE_DEBOUNCE_MS,
        onCorrupt: (error, backupPath) => {
          notices.add(
            'warning',
            `layout.json could not be read (${error.message}). A backup was saved as ${basename(backupPath)} and the layout was reset.`
          )
        },
        onWriteError: (error) => {
          log.error('Layout write failed', error)
        }
      })

      const service = new WidgetService({
        widgetsDir,
        builtinsDir,
        layout: layoutStore,
        notices,
        onBuiltinRefresh: (info) => {
          log.info('Refreshed builtin widget files', info)
        }
      })
      widgetService = service
      await service.load()

      const layoutService = new LayoutService({
        widgetService: service,
        notices,
        safe: effectiveSafe,
        cursor: () => cursorConfigFromSettings(settingsService.get()),
        systemDark: () => nativeTheme.shouldUseDarkColors
      })
      layout = layoutService

      configureWidgetSession()

      const wallpaperStore = new JsonStore<WallpaperFile>({
        file: join(userDataDir, 'wallpapers.json'),
        schema: wallpaperFileSchema,
        defaults: defaultWallpaperFile,
        debounceMs: LAYOUT_WRITE_DEBOUNCE_MS,
        onCorrupt: (error, backupPath) => {
          notices.add(
            'warning',
            `wallpapers.json could not be read (${error.message}). A backup was saved as ${basename(backupPath)} and the wallpaper library was reset.`
          )
        },
        onWriteError: (error) => {
          log.error('Wallpaper library write failed', error)
        }
      })
      const wallpaperService = new WallpaperService({
        store: wallpaperStore,
        wallpapersDir,
        thumbsDir: join(wallpapersDir, 'thumbs'),
        native: {
          readCurrentWallpaperPath,
          readCurrentWallpaperFit,
          setWallpaper,
          setWallpaperPath
        },
        thumbnails: new WallpaperThumbnails(join(wallpapersDir, 'thumbs')),
        notices,
        safe: effectiveSafe,
        builtinsDir: resourcePath('builtin-wallpapers')
      })
      wallpaper = wallpaperService
      await wallpaperService.load()

      const scanner = new AppScanner({
        roots: [
          join(
            process.env['ProgramData'] ?? 'C:/ProgramData',
            'Microsoft',
            'Windows',
            'Start Menu',
            'Programs'
          ),
          join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs')
        ],
        iconsDir: join(userDataDir, 'cache', 'icons'),
        readShortcut: (shortcutPath) => shell.readShortcutLink(shortcutPath),
        getFileIcon: (shortcutPath) => app.getFileIcon(shortcutPath, { size: 'large' }),
        createImage: (imagePath) => nativeImage.createFromPath(imagePath),
        steamRoots: discoverSteamRoots
      })
      appScanner = scanner

      const gridsStore = new JsonStore<AppGridFile>({
        file: join(userDataDir, 'grids.json'),
        schema: appGridFileSchema,
        defaults: () => ({ schema: 1, grids: {} }),
        debounceMs: LAYOUT_WRITE_DEBOUNCE_MS,
        onCorrupt: (error, backupPath) => {
          notices.add(
            'warning',
            `grids.json could not be read (${error.message}). A backup was saved as ${basename(backupPath)} and the app grid was reset.`
          )
        },
        onWriteError: (error) => {
          log.error('App grid write failed', error)
        }
      })
      const groupsStore = new JsonStore<AppGroupsFile>({
        file: join(userDataDir, 'groups.json'),
        schema: appGroupsFileSchema,
        defaults: () => ({ schema: 1, bundles: [] }),
        debounceMs: LAYOUT_WRITE_DEBOUNCE_MS,
        onCorrupt: (error, backupPath) => {
          notices.add(
            'warning',
            `groups.json could not be read (${error.message}). A backup was saved as ${basename(backupPath)} and bundles were reset.`
          )
        },
        onWriteError: (error) => {
          log.error('Bundle write failed', error)
        }
      })
      const grid = new AppGridService({
        grids: gridsStore,
        groups: groupsStore,
        scanner
      })
      appGrid = grid
      await grid.load()

      const launcher = new AppLauncher()
      const syncApps = (apps: AppEntry[]): void => {
        const scanned = scanner.scanned()
        launcher.setApps(
          scanned.map((entry) => ({
            id: entry.id,
            name: entry.name,
            launch: () => launchScannedApp(entry)
          }))
        )
        layoutService.broadcastWidgetEvent('apps', apps)
        taskbar?.notifyChanged()
      }
      scanner.onChange(syncApps)
      void scanner.refresh().catch((error: unknown) => log.error('Initial app scan failed', error))
      scanner.startWatching()

      const bundlePopover = new BundlePopoverService({
        appGrid: grid,
        launcher,
        onChanged: () => {
          layoutService.broadcastWidgetEvent('apps', scanner.list())
          taskbar?.notifyChanged()
        }
      })
      popover = bundlePopover

      const taskbarService = new TaskbarService({
        file: join(userDataDir, 'taskbar.json'),
        scanner,
        appGrid: grid,
        launcher,
        popover: bundlePopover,
        onChanged: (state) => {
          const settingsWindow = getSettingsWindow()
          if (settingsWindow && !settingsWindow.isDestroyed()) {
            settingsWindow.webContents.send(IPC.taskbarChanged, state)
          }
        }
      })
      taskbar = taskbarService
      await taskbarService.load()

      const stats = new SystemStatsSampler()
      systemStats = stats
      const media = new MediaService()
      mediaService = media
      media.onChange((snapshot) => {
        layoutService.broadcastWidgetEventToType('music', 'media', snapshot)
      })
      media.start()
      const widgetApi = new WidgetApiService({
        layout: layoutService,
        widgetService: service,
        storage: new WidgetStorageService(widgetsDir),
        stats,
        media,
        net: new NetProxy(`Weendows/${app.getVersion()}`),
        launcher,
        appScanner: scanner,
        appGrid: grid,
        popover: bundlePopover,
        logs: new WidgetLogService(),
        darkFor: (widgetId) =>
          layoutService.widgetIsDark(widgetId) ?? nativeTheme.shouldUseDarkColors
      })
      const ai = new AiService({
        config: aiConfig,
        secrets,
        widgetService: service,
        widgetApi,
        layout: layoutService
      })
      aiService = ai

      const hotkeyService = new HotkeyService(() => {
        setEditMode(!getEditMode())
      })
      hotkeys = hotkeyService

      const previewAppearances = new WidgetPreviewAppearanceService()
      registerIpcHandlers({
        widgetService: service,
        widgetApi,
        layout: layoutService,
        notices,
        ai,
        popover: bundlePopover,
        wallpaper: wallpaperService,
        appSettings: settingsService,
        systemCursor: cursorService,
        previewAppearances,
        startup: startupService,
        hotkeys: hotkeyService,
        scanner,
        appGrid: grid,
        taskbar: taskbarService,
        updater: updaterService,
        beforeQuit: prepareToQuit,
        safeMode: effectiveSafe,
        safeModeReason
      })

      onSettingsWindowClosed(() => {
        void ai.cancel()
      })
      registerWidgetProtocol(
        {
          widgetsDir,
          builtinsDir,
          sdkDir: resourcePath('widget-sdk'),
          fontsDir: resourcePath('fonts'),
          wallpapersDir
        },
        {
          resolveAppearance: (host, requestUrl) => {
            const url = new URL(requestUrl)
            const token = url.searchParams.get('appearance')
            if (token) {
              const preview = previewAppearances.get(token)
              if (preview) {
                const background = preview.appearance.bgImage
                if (preview.assetWidgetId && background && !background.startsWith('data:')) {
                  return {
                    appearance: {
                      ...preview.appearance,
                      bgImage: `widget://${preview.assetWidgetId}/${background}`
                    },
                    theme: preview.theme
                  }
                }
                return preview
              }
            }
            const queryTheme = url.searchParams.get('theme')
            const fallbackTheme: 'dark' | 'light' =
              queryTheme === 'light' || queryTheme === 'dark'
                ? queryTheme
                : resolveTheme('system', nativeTheme.shouldUseDarkColors)
            const placement = service.getPlacement(host)
            if (!placement) {
              return { appearance: resolveWidgetAppearance(null), theme: fallbackTheme }
            }
            const appearance = resolveWidgetAppearance(placement)
            return {
              appearance,
              theme: resolveWidgetTheme(
                appearance.themeOverride,
                'system',
                nativeTheme.shouldUseDarkColors
              )
            }
          }
        }
      )
      registerIconProtocol({ iconsDir: join(userDataDir, 'cache', 'icons') })
      registerWallpaperProtocol({ wallpapersDir })
      taskbarService.start()

      const strategy = resolveWallpaperStrategy()
      const live = new WallpaperLiveService({
        service: wallpaperService,
        strategy: strategy.requested,
        safe: effectiveSafe,
        notices
      })
      wallpaperLive = live

      wallpaperService.onChanged((state) => {
        const settings = getSettingsWindow()
        if (settings && !settings.isDestroyed()) {
          settings.webContents.send(IPC.wallpaperChanged, state)
        }
      })

      const broadcastTheme = (): void => {
        const themeEvent = {
          theme: settingsService.get().theme,
          dark:
            resolveTheme(settingsService.get().theme, nativeTheme.shouldUseDarkColors) === 'dark'
        }
        layoutService.broadcastState()
        const settings = getSettingsWindow()
        if (settings && !settings.isDestroyed()) {
          settings.webContents.send(IPC.settingsThemeChanged, themeEvent)
        }
      }
      nativeTheme.on('updated', broadcastTheme)

      tray = createTray({
        version: app.getVersion(),
        openSettings: showSettingsWindow,
        quit: () => app.quit(),
        getEditMode,
        toggleEditMode,
        getAddableWidgets: () =>
          BUILTIN_WIDGETS.map((widget) => ({ type: widget.type, name: widget.name })),
        addWidget: (builtinType) => {
          void layoutService.addWidget(builtinType).catch((error: unknown) => {
            const message = error instanceof Error ? error.message : String(error)
            notices.add('error', `Could not add widget: ${message}`)
          })
        },
        getLiveWallpaperPaused: effectiveSafe ? undefined : () => live.isUserPaused(),
        toggleLiveWallpaperPause: effectiveSafe ? undefined : () => live.toggleUserPaused()
      })

      onEditModeChanged(() => {
        layoutService.broadcastState()
        layoutService.broadcastWidgetEvent('editmode', { editMode: getEditMode() })
        tray?.refresh()
        const settings = getSettingsWindow()
        if (settings && !settings.isDestroyed()) {
          settings.webContents.send(IPC.editModeChanged, getEditMode())
        }
      })

      layoutService.onWidgetsChanged(() => {
        const settings = getSettingsWindow()
        if (settings && !settings.isDestroyed()) {
          settings.webContents.send(IPC.widgetsChanged)
        }
      })

      layoutService.onWidgetDisabled((info) => {
        const settings = getSettingsWindow()
        if (settings && !settings.isDestroyed()) {
          settings.webContents.send(IPC.widgetDisabled, info)
        }
      })

      notices.onChange((items) => {
        const settings = getSettingsWindow()
        if (settings && !settings.isDestroyed()) {
          settings.webContents.send(IPC.noticesChanged, items)
        }
      })

      const hotkey = hotkeyService.register(settingsService.get().hotkey)
      if (!hotkey.ok) {
        notices.add(
          'warning',
          `The global edit-layout hotkey could not be registered${hotkey.error ? `: ${hotkey.error}` : ''}. Choose another shortcut in Settings or use the tray menu.`
        )
      }

      metricsLogger = new MetricsLogger()
      metricsLogger.start()
      updaterService.start()

      await wallpaperService.start()
      layoutService.start()
      live.start()

      if (!effectiveSafe) {
        await layoutService.ensureFirstRun()
        await layoutService.restore()
      }

      if (shouldShowSettings) {
        showSettingsWindow()
      }
    })
    .catch((error: unknown) => {
      console.error(error)
      app.quit()
    })
}
