import { useEffect, useRef, useState, type JSX, type MouseEvent as ReactMouseEvent } from 'react'
import { cursorImage, DEFAULT_CURSOR_CONFIG } from '../../shared/cursor'
import type {
  CursorClickAnimation,
  CursorConfig,
  CursorStyle,
  GeneralState
} from '../../shared/types'
import { CURSOR_CLICK_ANIMATIONS, CURSOR_STYLES, SYSTEM_CURSOR_STYLES } from '../../shared/types'
import { t } from '../i18n'
import ColorPicker from './ColorPicker'
import ConfirmDialog from './ConfirmDialog'
import SliderField from './SliderField'
import type { ToastLevel } from './useToasts'

const CURSOR_LABEL_KEYS: Record<CursorStyle, string> = {
  system: 'general.cursorSystem',
  pixel: 'general.cursorPixel',
  crosshair: 'general.cursorCrosshair'
}

const CURSOR_HINT_KEYS: Record<CursorStyle, string> = {
  system: 'general.cursorSystemHint',
  pixel: 'general.cursorPixelHint',
  crosshair: 'general.cursorCrosshairHint'
}

const ANIMATION_LABEL_KEYS: Record<CursorClickAnimation, string> = {
  ripple: 'cursor.animationRipple',
  burst: 'cursor.animationBurst',
  none: 'cursor.animationNone'
}

interface CursorPanelProps {
  general: GeneralState
  onGeneral: (general: GeneralState) => void
  toast: (message: string, level?: ToastLevel) => void
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function cursorCss(config: CursorConfig): string {
  const image = cursorImage(config)
  return image ? `url("${image.url}") ${image.hotspotX} ${image.hotspotY}, auto` : 'auto'
}

/**
 * Phase 1 cursor tab. Every control instant-applies through
 * window.api.setCursor(partial); there are no Apply/Cancel buttons.
 */
export default function CursorPanel({ general, onGeneral, toast }: CursorPanelProps): JSX.Element {
  const saved = general.cursor
  const [hoverStyle, setHoverStyle] = useState<CursorStyle | null>(null)
  const [stage, setStage] = useState<'dark' | 'light'>('dark')
  const [pulse, setPulse] = useState<{ id: number; x: number; y: number } | null>(null)
  const [confirmReset, setConfirmReset] = useState(false)
  const [resetting, setResetting] = useState(false)
  const commitSeqRef = useRef(0)

  const systemStyle = saved.style === 'system'
  const systemWideSupported =
    !systemStyle && (SYSTEM_CURSOR_STYLES as readonly string[]).includes(saved.style)

  const previewStyle = hoverStyle ?? saved.style
  const previewImage = cursorImage({ ...saved, style: previewStyle })
  const stageCursor = previewImage
    ? `url("${previewImage.url}") ${previewImage.hotspotX} ${previewImage.hotspotY}, auto`
    : 'auto'

  // Whole-window --hl-app-cursor preview: while a style card is hovered the
  // hovered shape wins; leaving the card (or this panel) restores the saved
  // config, which App.tsx also re-applies on every persisted change.
  useEffect(() => {
    if (!hoverStyle) {
      return
    }
    const root = document.documentElement
    root.style.setProperty('--hl-app-cursor', cursorCss({ ...saved, style: hoverStyle }))
    return () => {
      root.style.setProperty('--hl-app-cursor', cursorCss(saved))
    }
  }, [hoverStyle, saved])

  const commit = (patch: Partial<CursorConfig>): void => {
    const seq = ++commitSeqRef.current
    // Optimistic update so slider thumbs do not snap back mid-drag while the
    // IPC round-trip is in flight.
    onGeneral({ ...general, cursor: { ...saved, ...patch } })
    void window.api
      .setCursor(patch)
      .then((next) => {
        // Only the newest in-flight commit may publish server truth; stale
        // responses from earlier drags are dropped.
        if (seq === commitSeqRef.current) {
          onGeneral(next)
        }
      })
      .catch((error: unknown) => {
        if (seq === commitSeqRef.current) {
          toast(errorMessage(error), 'error')
        }
      })
  }

  const chooseStyle = (style: CursorStyle): void => {
    if (style === 'system' && saved.systemWide) {
      // Picking the OS pointer can never stay system-wide; drop the flag in
      // the same instant-apply call so the gate in ipc.ts never rejects.
      commit({ style, systemWide: false })
      return
    }
    commit({ style })
  }

  const handleStageClick = (event: ReactMouseEvent<HTMLDivElement>): void => {
    const rect = event.currentTarget.getBoundingClientRect()
    setPulse((current) => ({
      id: (current?.id ?? 0) + 1,
      x: event.clientX - rect.left,
      y: event.clientY - rect.top
    }))
  }

  const resetToDefaults = async (): Promise<void> => {
    setResetting(true)
    try {
      onGeneral(await window.api.setCursor(DEFAULT_CURSOR_CONFIG))
      toast(t('cursor.resetDone'), 'success')
    } catch (error) {
      toast(errorMessage(error), 'error')
    } finally {
      setResetting(false)
      setConfirmReset(false)
    }
  }

  return (
    <div className="cursor-panel">
      <section className="panel panel-wide">
        <div className="panel-copy">
          <h2>{t('cursor.styleTitle')}</h2>
          <p>{t('general.cursorBody')}</p>
        </div>

        <div className="cursor-panel-stagebar">
          <span className="cursor-panel-stage-label">{t('cursor.stageLabel')}</span>
          <div className="segmented-control" role="radiogroup" aria-label={t('cursor.stageLabel')}>
            {(
              [
                ['dark', t('cursor.stageDark')],
                ['light', t('cursor.stageLight')]
              ] as const
            ).map(([value, label]) => (
              <button
                type="button"
                role="radio"
                aria-checked={stage === value}
                className={stage === value ? 'segment-active' : ''}
                key={value}
                onClick={() => setStage(value)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div
          className="cursor-panel-stage"
          data-stage={stage}
          style={{ cursor: stageCursor }}
          onClick={handleStageClick}
        >
          <div className="cursor-panel-stage-card">
            <span className="cursor-panel-stage-dot" aria-hidden="true" />
            <span className="cursor-panel-stage-line" aria-hidden="true" />
            <span className="cursor-panel-stage-line short" aria-hidden="true" />
          </div>
          <div className="cursor-panel-stage-card muted" aria-hidden="true">
            <span className="cursor-panel-stage-line" />
            <span className="cursor-panel-stage-line short" />
          </div>
          {previewImage && (
            <img
              className="cursor-panel-stage-image"
              src={previewImage.url}
              alt=""
              style={{ opacity: 0.55 + saved.opacity * 0.45 }}
              draggable={false}
            />
          )}
          <span className="cursor-panel-stage-hint">{t('cursor.stageHint')}</span>
          {saved.clickAnimation !== 'none' && pulse && (
            <span
              key={pulse.id}
              className={`cursor-panel-pulse pulse-${saved.clickAnimation}`}
              style={{ left: pulse.x, top: pulse.y, color: saved.color }}
              aria-hidden="true"
            />
          )}
        </div>

        <div
          className="cursor-panel-styles"
          role="radiogroup"
          aria-label={t('cursor.styleTitle')}
          onMouseLeave={() => setHoverStyle(null)}
        >
          {CURSOR_STYLES.map((style) => {
            const image = cursorImage({ ...saved, style })
            return (
              <button
                type="button"
                role="radio"
                aria-checked={saved.style === style}
                className={
                  saved.style === style ? 'cursor-style cursor-style-active' : 'cursor-style'
                }
                key={style}
                onMouseEnter={() => setHoverStyle(style)}
                onFocus={() => setHoverStyle(style)}
                onBlur={() => setHoverStyle(null)}
                onClick={() => chooseStyle(style)}
              >
                <span
                  className="cursor-style-art"
                  style={image ? { backgroundImage: `url("${image.url}")` } : undefined}
                  aria-hidden="true"
                >
                  {!image && <span className="cursor-style-system" />}
                </span>
                <span>{t(CURSOR_LABEL_KEYS[style])}</span>
              </button>
            )
          })}
        </div>
        <p className="cursor-panel-hint">{t(CURSOR_HINT_KEYS[previewStyle])}</p>
      </section>

      <section className="panel panel-wide">
        <div className="panel-copy">
          <h2>{t('cursor.colorSizeTitle')}</h2>
          <p>{t('cursor.colorSizeBody')}</p>
        </div>
        <div className="cursor-panel-controls">
          <ColorPicker
            label={t('cursor.color')}
            value={saved.color}
            disabled={systemStyle}
            onChange={(color) => commit({ color })}
          />
          <div className="cursor-panel-sliders">
            <SliderField
              label={t('cursor.size')}
              value={saved.size}
              min={8}
              max={24}
              suffix="px"
              disabled={systemStyle}
              onChange={(size) => commit({ size })}
            />
            <SliderField
              label={t('cursor.opacity')}
              value={Math.round(saved.opacity * 100)}
              min={10}
              max={100}
              suffix="%"
              disabled={systemStyle}
              onChange={(opacity) => commit({ opacity: opacity / 100 })}
            />
          </div>
        </div>
      </section>

      <section className="panel panel-wide">
        <div className="panel-copy">
          <h2>{t('cursor.effectsTitle')}</h2>
          <p>{t('cursor.effectsBody')}</p>
        </div>
        <div className="cursor-panel-controls">
          <div className="cursor-panel-sliders">
            <SliderField
              label={t('cursor.glow')}
              value={Math.round(saved.glowIntensity * 100)}
              min={0}
              max={100}
              suffix="%"
              disabled={systemStyle}
              onChange={(glow) => commit({ glowIntensity: glow / 100 })}
            />
          </div>
          <div className="cursor-panel-animation">
            <span className="cursor-panel-animation-label">{t('cursor.clickAnimation')}</span>
            <div
              className="segmented-control"
              role="radiogroup"
              aria-label={t('cursor.clickAnimation')}
            >
              {CURSOR_CLICK_ANIMATIONS.map((animation) => (
                <button
                  type="button"
                  role="radio"
                  aria-checked={saved.clickAnimation === animation}
                  className={saved.clickAnimation === animation ? 'segment-active' : ''}
                  key={animation}
                  disabled={systemStyle}
                  onClick={() => commit({ clickAnimation: animation })}
                >
                  {t(ANIMATION_LABEL_KEYS[animation])}
                </button>
              ))}
            </div>
          </div>
        </div>
        <p className="cursor-panel-hint">{t('cursor.glowHint')}</p>
      </section>

      {general.platform === 'win32' && (
        <section className="panel panel-wide">
          <div className="panel-copy">
            <h2>{t('cursor.systemWideTitle')}</h2>
            <p>{t('cursor.systemWideBody')}</p>
          </div>
          <div className="setting-row setting-row-compact cursor-panel-sysrow">
            <div>
              <strong>{t('general.cursorSystemWide')}</strong>
              <span>
                {!systemWideSupported
                  ? t('cursor.systemWideUnsupported')
                  : t('general.cursorSystemWideHint')}
              </span>
              {systemWideSupported && <span>{t('cursor.systemWideGeneratedHint')}</span>}
            </div>
            <label className="switch">
              <input
                type="checkbox"
                role="switch"
                aria-label={t('general.cursorSystemWide')}
                checked={saved.systemWide && systemWideSupported}
                disabled={!systemWideSupported}
                onChange={(event) => commit({ systemWide: event.target.checked })}
              />
              <span aria-hidden="true" />
            </label>
          </div>
        </section>
      )}

      <div className="cursor-panel-actions">
        <button type="button" className="button-quiet" onClick={() => setConfirmReset(true)}>
          {t('cursor.reset')}
        </button>
      </div>

      {confirmReset && (
        <ConfirmDialog
          title={t('cursor.reset')}
          message={t('cursor.resetConfirm')}
          confirmLabel={t('cursor.reset')}
          cancelLabel={t('common.cancel')}
          tone="danger"
          pending={resetting}
          onConfirm={() => void resetToDefaults()}
          onCancel={() => setConfirmReset(false)}
        />
      )}
    </div>
  )
}
