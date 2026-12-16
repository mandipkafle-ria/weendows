import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type JSX
} from 'react'
import type {
  AppBundleSummary,
  AppEntry,
  TaskbarAnchor,
  TaskbarItemRef,
  TaskbarState
} from '../../shared/types'

/**
 * The taskbar renderer keeps hardcoded English strings (same pattern as before
 * Phase 2) — they are all declared here so a later i18n pass has one place to
 * wire up. Do not scatter literals through the components below.
 */
const STR = {
  settingsTitle: 'Weendows settings',
  openSettings: 'Open Weendows settings',
  unavailableApp: 'Unavailable app',
  unavailableFolder: 'Unavailable folder',
  empty: 'Pin apps in Weendows settings',
  showMore: 'Show more pinned items',
  showLess: 'Show fewer pinned items',
  overflowGroup: 'Overflow pinned items',
  bundle: (name: string, count: number): string =>
    `${name}, folder, ${count} ${count === 1 ? 'app' : 'apps'}`
} as const

/** Cap the extra window height the renderer may request for the tray. */
const OVERFLOW_MAX_EXTRA = 320

function itemKey(item: TaskbarItemRef): string {
  return item.type === 'app' ? `app:${item.appId}` : `bundle:${item.bundleId}`
}

/** Button rect in taskbar-window coordinates — what popover positioning expects. */
function anchorFrom(element: HTMLElement): TaskbarAnchor {
  const rect = element.getBoundingClientRect()
  return { x: rect.left, y: rect.top, width: rect.width, height: rect.height }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function formatTime(date: Date): string {
  return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
}

function formatDate(date: Date): string {
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

function AppIcon({ app }: { app: AppEntry | null }): JSX.Element {
  if (app?.iconUrl) {
    return <img className="tb-icon" src={app.iconUrl} alt="" draggable={false} />
  }
  const label = app?.name?.trim().slice(0, 1).toUpperCase() || '?'
  return (
    <span className="tb-fallback" aria-hidden="true">
      {label}
    </span>
  )
}

function TaskbarButton({
  item,
  apps,
  bundles,
  showLabel,
  clipped,
  onLaunch,
  onOpenBundle,
  onContextMenu
}: {
  item: TaskbarItemRef
  apps: Map<string, AppEntry>
  bundles: Map<string, AppBundleSummary>
  showLabel: boolean
  /** Bar copy of a pin the overflow tray also lists: hide from AT, untabbable. */
  clipped?: boolean
  onLaunch: (appId: string) => void
  onOpenBundle: (bundleId: string, button: HTMLButtonElement) => void
  onContextMenu: (item: TaskbarItemRef, anchor: TaskbarAnchor) => void
}): JSX.Element {
  const hideFromAT = clipped ? { 'aria-hidden': true, tabIndex: -1 } : {}
  if (item.type === 'app') {
    const app = apps.get(item.appId) ?? null
    const name = app?.name ?? STR.unavailableApp
    return (
      <button
        type="button"
        className="tb-item"
        title={name}
        aria-label={name}
        {...hideFromAT}
        onClick={() => app && onLaunch(app.id)}
        onContextMenu={(event) => {
          event.preventDefault()
          onContextMenu(item, anchorFrom(event.currentTarget))
        }}
        disabled={!app}
      >
        <AppIcon app={app} />
        {showLabel && <span className="tb-label">{name}</span>}
      </button>
    )
  }

  const bundle = bundles.get(item.bundleId)
  const name = bundle ? bundle.name : STR.unavailableFolder
  const aria = bundle ? STR.bundle(bundle.name, bundle.apps.length) : STR.unavailableFolder
  return (
    <button
      type="button"
      className="tb-item tb-bundle"
      title={aria}
      aria-label={aria}
      {...hideFromAT}
      onClick={(event) => bundle && onOpenBundle(bundle.id, event.currentTarget)}
      onContextMenu={(event) => {
        event.preventDefault()
        onContextMenu(item, anchorFrom(event.currentTarget))
      }}
      disabled={!bundle}
    >
      <AppIcon app={bundle?.apps[0] ?? null} />
      {showLabel && <span className="tb-label">{name}</span>}
      {bundle && bundle.apps.length > 1 && <span className="tb-badge">{bundle.apps.length}</span>}
    </button>
  )
}

function OverflowChevron({
  expanded,
  position,
  onToggle
}: {
  expanded: boolean
  position: 'top' | 'bottom'
  onToggle: () => void
}): JSX.Element {
  return (
    <button
      type="button"
      className="tb-overflow-toggle"
      data-position={position}
      data-expanded={expanded ? '' : undefined}
      title={expanded ? STR.showLess : STR.showMore}
      aria-label={expanded ? STR.showLess : STR.showMore}
      aria-expanded={expanded}
      onClick={onToggle}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path
          d="m9 6 6 6-6 6"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </button>
  )
}

export default function App(): JSX.Element {
  const [state, setState] = useState<TaskbarState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [now, setNow] = useState(() => new Date())
  // Overflow tray: `hiddenKeys` are pins clipped by .tb-items' overflow, the
  // panel is rendered inside the window and its measured height is shipped to
  // main so only main resizes the window.
  const [overflowExpanded, setOverflowExpanded] = useState(false)
  const [hiddenKeys, setHiddenKeys] = useState<string[]>([])
  const [panelHeight, setPanelHeight] = useState(0)
  const itemsRef = useRef<HTMLDivElement | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  // Sentinel-null: the first effect run must always ship (false, 0) so main
  // and renderer agree even if main still holds a stale expanded height.
  const sentRef = useRef<{ expanded: boolean; extra: number } | null>(null)

  useEffect(() => {
    let cancelled = false
    void window.taskbarApi
      .getState()
      .then((next) => {
        if (!cancelled) {
          setState(next)
        }
      })
      .catch((loadError: unknown) => {
        if (!cancelled) {
          setError(errorMessage(loadError))
        }
      })
    const off = window.taskbarApi.onState((next) => {
      setState(next)
      // A disabled bar closes its window; collapse defensively so a stale
      // expanded flag cannot be sent again on the next render.
      if (!next.settings.enabled) {
        setOverflowExpanded(false)
      }
    })
    return () => {
      cancelled = true
      off()
    }
  }, [])

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 15000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!error) {
      return
    }
    const timer = window.setTimeout(() => setError(null), 5000)
    return () => window.clearTimeout(timer)
  }, [error])

  const apps = useMemo(
    () => new Map((state?.apps ?? []).map((app) => [app.id, app])),
    [state?.apps]
  )
  const bundles = useMemo(
    () => new Map((state?.bundles ?? []).map((bundle) => [bundle.id, bundle])),
    [state?.bundles]
  )

  const settings = state?.settings ?? null

  // Measure which pins spill past the items row (the row clips them, but the
  // element rects still report their layout position). ResizeObserver catches
  // width changes; the effect also re-runs whenever settings change.
  useEffect(() => {
    const container = itemsRef.current
    if (!settings || !container) {
      return
    }
    const measure = (): void => {
      const box = container.getBoundingClientRect()
      const hidden: string[] = []
      const nodes = container.querySelectorAll<HTMLElement>('.tb-item')
      nodes.forEach((node, index) => {
        const item = settings.items[index]
        if (!item) {
          return
        }
        // Center/right alignment can push the first pins past the left edge
        // too, so clip on either side counts as hidden.
        const rect = node.getBoundingClientRect()
        if (rect.right > box.right + 0.5 || rect.left < box.left - 0.5) {
          hidden.push(itemKey(item))
        }
      })
      setHiddenKeys((previous) =>
        previous.length === hidden.length && previous.every((key, index) => key === hidden[index])
          ? previous
          : hidden
      )
      // Nothing spills anymore → drop the tray flag here rather than in a
      // separate effect (the measurement is what knows the answer).
      setOverflowExpanded((current) => (current && hidden.length === 0 ? false : current))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(container)
    return () => observer.disconnect()
  }, [settings])

  // Measure the rendered tray so main can size the window around it.
  useLayoutEffect(() => {
    if (!overflowExpanded) {
      return
    }
    const element = panelRef.current
    const height = element ? Math.ceil(element.offsetHeight) : 0
    setPanelHeight((previous) => (previous === height ? previous : height))
  }, [overflowExpanded, hiddenKeys, settings])

  // Ship (expanded, height) to main only when the tuple actually changes so
  // re-renders and re-measures cannot turn into an IPC loop.
  useEffect(() => {
    const extra = overflowExpanded ? Math.min(OVERFLOW_MAX_EXTRA, panelHeight) : 0
    if (
      sentRef.current &&
      sentRef.current.expanded === overflowExpanded &&
      sentRef.current.extra === extra
    ) {
      return
    }
    sentRef.current = { expanded: overflowExpanded, extra }
    void window.taskbarApi.setOverflowExpanded(overflowExpanded, extra).catch((sendError) => {
      // Failed sends must retry on the next effect run instead of being skipped
      // as already-delivered.
      sentRef.current = null
      setError(errorMessage(sendError))
    })
  }, [overflowExpanded, panelHeight])

  // Escape collapses the tray. The window is focusable:false so this only
  // fires if it ever holds focus — kept as a best-effort guard.
  useEffect(() => {
    if (!overflowExpanded) {
      return
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setOverflowExpanded(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [overflowExpanded])

  if (!settings) {
    return <div className="taskbar-root taskbar-empty-window" />
  }

  const collapseOverflow = (): void => setOverflowExpanded(false)

  const launch = (appId: string): void => {
    collapseOverflow()
    void window.taskbarApi.launchApp(appId).catch((launchError: unknown) => {
      setError(errorMessage(launchError))
    })
  }

  const openBundle = (bundleId: string, button: HTMLButtonElement): void => {
    collapseOverflow()
    const rect = button.getBoundingClientRect()
    void window.taskbarApi
      .openBundle(bundleId, {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height
      })
      .catch((openError: unknown) => {
        setError(errorMessage(openError))
      })
  }

  const showItemMenu = (item: TaskbarItemRef, anchor: TaskbarAnchor): void => {
    void window.taskbarApi.showItemMenu(item, anchor).catch((menuError: unknown) => {
      setError(errorMessage(menuError))
    })
  }

  // Alignment moves the pinned-items group only; the start button is app
  // chrome and stays pinned to the left edge (the clock already sits right).
  const justifyContent =
    settings.alignment === 'center'
      ? 'center'
      : settings.alignment === 'right'
        ? 'flex-end'
        : 'flex-start'

  // Corner radius only applies once the bar is inset by a margin; at margin 0
  // the window itself is the bar and a radius would clip it against nothing.
  const effectiveRadius = settings.margin > 0 ? settings.cornerRadius : 0

  const rootStyle = {
    '--tb-opacity': settings.opacity,
    '--tb-icon-size': `${settings.iconSize}px`,
    '--tb-blur': `${settings.blurIntensity}px`,
    '--tb-radius': `${effectiveRadius}px`,
    ...(settings.customColor ? { '--tb-custom-bg': settings.customColor } : {})
  } as CSSProperties

  const hiddenSet = new Set(hiddenKeys)
  const hiddenItems = settings.items.filter((item) => hiddenSet.has(itemKey(item)))
  const buttonProps = {
    apps,
    bundles,
    showLabel: settings.showLabels,
    onLaunch: launch,
    onOpenBundle: openBundle,
    onContextMenu: showItemMenu
  }

  const overflowPanel =
    overflowExpanded && hiddenItems.length > 0 ? (
      <div className="tb-overflow" ref={panelRef} role="group" aria-label={STR.overflowGroup}>
        <div className="tb-overflow-grid">
          {hiddenItems.map((item) => (
            <TaskbarButton key={itemKey(item)} item={item} {...buttonProps} />
          ))}
        </div>
      </div>
    ) : null

  return (
    <div
      className="taskbar-root"
      data-theme={settings.theme}
      data-position={settings.position}
      data-labels={settings.showLabels ? '1' : '0'}
      data-custom-bg={settings.customColor ? '' : undefined}
      style={rootStyle}
    >
      {/* Bottom-anchored bars grow upward, so the tray renders above the bar;
          top-anchored bars grow downward. */}
      {settings.position === 'bottom' && overflowPanel}

      <div className="taskbar">
        {settings.showSettingsButton && (
          <button
            type="button"
            className="tb-start"
            title={STR.settingsTitle}
            aria-label={STR.openSettings}
            onClick={() => window.taskbarApi.openSettings()}
          >
            <span className="tb-mark" aria-hidden="true" />
          </button>
        )}

        <div className="tb-items" ref={itemsRef} style={{ justifyContent }}>
          {settings.items.length === 0 ? (
            <span className="tb-empty">{STR.empty}</span>
          ) : (
            settings.items.map((item) => (
              <TaskbarButton
                key={itemKey(item)}
                item={item}
                clipped={hiddenSet.has(itemKey(item))}
                {...buttonProps}
              />
            ))
          )}
        </div>

        {hiddenKeys.length > 0 && (
          <OverflowChevron
            expanded={overflowExpanded}
            position={settings.position}
            onToggle={() => setOverflowExpanded((current) => !current)}
          />
        )}

        {settings.showClock && (
          <div className="tb-clock">
            <span className="tb-time">{formatTime(now)}</span>
            <span className="tb-date">{formatDate(now)}</span>
          </div>
        )}

        {error && <div className="tb-error">{error}</div>}
      </div>

      {settings.position === 'top' && overflowPanel}
    </div>
  )
}
