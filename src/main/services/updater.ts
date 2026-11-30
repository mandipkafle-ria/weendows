import { app, Notification } from 'electron'
import { autoUpdater } from 'electron-updater'
import type { UpdateState } from '../../shared/types'
import log from './logger'
import { allowPrerelease, updaterPolicy } from './updater-policy'

const RELEASE_PAGE = 'https://github.com/mandipkafle-ria/weendows/releases/tag/v'
const FIRST_CHECK_DELAY_MS = 60_000
const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000

export interface UpdaterServiceOptions {
  enabled: () => boolean
  onState: (state: UpdateState) => void
}

function portableBuild(): boolean {
  return Boolean(process.env['PORTABLE_EXECUTABLE_FILE'])
}

function reasonMessage(reason: UpdateState['reason']): string | null {
  if (reason === 'development') {
    return 'Update checks run only in an installed build.'
  }
  if (reason === 'portable') {
    return 'The portable build does not update itself.'
  }
  if (reason === 'disabled') {
    return 'Update checks are turned off.'
  }
  return null
}

export class UpdaterService {
  private readonly options: UpdaterServiceOptions
  private state: UpdateState
  private checkTimer: NodeJS.Timeout | null = null
  private intervalTimer: NodeJS.Timeout | null = null
  private started = false
  private notifiedVersion: string | null = null

  constructor(options: UpdaterServiceOptions) {
    this.options = options
    const portable = portableBuild()
    const policy = updaterPolicy({
      packaged: app.isPackaged,
      portable,
      enabled: options.enabled()
    })
    this.state = {
      status: policy.allowed ? 'idle' : 'disabled',
      version: null,
      releaseUrl: null,
      error: null,
      checkedAt: null,
      enabled: options.enabled(),
      portable,
      canCheck: app.isPackaged && !portable,
      reason: policy.reason
    }
  }

  start(): void {
    if (this.started) {
      return
    }
    this.started = true

    autoUpdater.logger = log
    autoUpdater.autoDownload = false
    autoUpdater.autoInstallOnAppQuit = false
    autoUpdater.allowPrerelease = allowPrerelease(app.getVersion())

    autoUpdater.on('checking-for-update', () => {
      this.setState({ status: 'checking', error: null })
    })
    autoUpdater.on('update-available', (info) => {
      this.setState({
        status: 'available',
        version: info.version,
        releaseUrl: `${RELEASE_PAGE}${info.version}`,
        error: null,
        checkedAt: new Date().toISOString()
      })
      this.notify(info.version)
    })
    autoUpdater.on('update-not-available', () => {
      this.setState({
        status: 'up-to-date',
        version: null,
        releaseUrl: null,
        error: null,
        checkedAt: new Date().toISOString()
      })
    })
    autoUpdater.on('download-progress', () => {
      if (this.state.status !== 'downloading') {
        this.setState({ status: 'downloading' })
      }
    })
    autoUpdater.on('update-downloaded', (info) => {
      this.setState({
        status: 'ready',
        version: info.version,
        releaseUrl: `${RELEASE_PAGE}${info.version}`,
        error: null
      })
    })
    autoUpdater.on('error', (error) => {
      log.warn(`Updater error: ${error.message}`)
      this.setState({ status: 'error', error: error.message })
    })

    this.schedule()
  }

  getState(): UpdateState {
    return { ...this.state }
  }

  syncEnabled(enabled: boolean): void {
    this.setState({
      enabled,
      reason: enabled ? this.policyReason() : 'disabled',
      status: !enabled ? 'disabled' : this.state.status === 'disabled' ? 'idle' : this.state.status
    })
    if (enabled) {
      this.schedule()
    } else {
      this.clearTimers()
    }
  }

  async checkNow(): Promise<UpdateState> {
    const policy = this.policy()
    if (!policy.allowed) {
      this.setState({
        status: 'disabled',
        reason: policy.reason,
        error: null,
        enabled: this.options.enabled()
      })
      return this.getState()
    }

    this.setState({ status: 'checking', error: null })
    try {
      await autoUpdater.checkForUpdates()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      log.warn(`Update check failed: ${message}`)
      this.setState({ status: 'error', error: message, checkedAt: new Date().toISOString() })
    }
    return this.getState()
  }

  async download(): Promise<UpdateState> {
    if (this.state.status === 'ready') {
      return this.getState()
    }
    if (this.state.status !== 'available') {
      return this.getState()
    }
    this.setState({ status: 'downloading', error: null })
    try {
      await autoUpdater.downloadUpdate()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      log.warn(`Update download failed: ${message}`)
      this.setState({ status: 'error', error: message })
    }
    return this.getState()
  }

  async install(beforeQuit: () => Promise<void>): Promise<void> {
    if (this.state.status !== 'ready') {
      return
    }
    try {
      await beforeQuit()
      autoUpdater.quitAndInstall(false, true)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      log.warn(`Update install failed: ${message}`)
      this.setState({ status: 'error', error: message })
    }
  }

  stop(): void {
    this.clearTimers()
  }

  private policy(): ReturnType<typeof updaterPolicy> {
    return updaterPolicy({
      packaged: app.isPackaged,
      portable: this.state.portable,
      enabled: this.options.enabled()
    })
  }

  private policyReason(): UpdateState['reason'] {
    return this.policy().reason
  }

  private schedule(): void {
    this.clearTimers()
    if (!this.policy().allowed) {
      return
    }
    this.checkTimer = setTimeout(() => {
      this.checkTimer = null
      if (this.policy().allowed) {
        void this.checkNow()
      }
      this.intervalTimer = setInterval(() => {
        if (this.policy().allowed) {
          void this.checkNow()
        }
      }, CHECK_INTERVAL_MS)
    }, FIRST_CHECK_DELAY_MS)
  }

  private clearTimers(): void {
    if (this.checkTimer) {
      clearTimeout(this.checkTimer)
      this.checkTimer = null
    }
    if (this.intervalTimer) {
      clearInterval(this.intervalTimer)
      this.intervalTimer = null
    }
  }

  private notify(version: string): void {
    if (this.notifiedVersion === version || !Notification.isSupported()) {
      return
    }
    this.notifiedVersion = version
    new Notification({
      title: 'Weendows update',
      body: `Version ${version} is available. Open Settings, About.`
    }).show()
  }

  private setState(patch: Partial<UpdateState>): void {
    this.state = {
      ...this.state,
      ...patch,
      enabled: this.options.enabled(),
      portable: this.state.portable,
      canCheck: app.isPackaged && !this.state.portable,
      reason: reasonMessage(patch.reason !== undefined ? patch.reason : this.state.reason)
    }
    this.options.onState(this.getState())
  }
}
