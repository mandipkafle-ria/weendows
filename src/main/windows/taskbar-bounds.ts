import type { TaskbarPosition, TaskbarSettingsFile } from '../../shared/types'

export interface TaskbarRect {
  x: number
  y: number
  width: number
  height: number
}

export interface TaskbarDisplayLike {
  bounds: TaskbarRect
  workArea: TaskbarRect
}

export type TaskbarBoundsSettings = Pick<TaskbarSettingsFile, 'mode' | 'position' | 'height'> & {
  /** Inset from the screen edges; omitted/0 keeps the historic full-bleed rect. */
  margin?: number
}

/** Floating inset (0 = full-bleed). Clamped to the 0-32 range the settings schema allows. */
function clampMargin(margin: number | undefined): number {
  if (typeof margin !== 'number' || !Number.isFinite(margin)) {
    return 0
  }
  return Math.max(0, Math.min(32, Math.round(margin)))
}

export function taskbarBoundsFor(
  display: TaskbarDisplayLike,
  settings: TaskbarBoundsSettings
): TaskbarRect {
  const area = settings.mode === 'replace' ? display.bounds : display.workArea
  const height = Math.max(36, Math.min(72, Math.round(settings.height)))
  const margin = clampMargin(settings.margin)
  const y = settings.position === 'top' ? area.y + margin : area.y + area.height - height - margin
  return {
    x: area.x + margin,
    y: Math.round(y),
    width: area.width - margin * 2,
    height
  }
}

/**
 * Grows a bar rect for the expanded overflow tray. Bottom-anchored bars grow
 * upward (y shifts by the extra height so the bar keeps its screen-edge
 * offset); top-anchored bars grow downward.
 */
export function taskbarOverflowRect(
  rect: TaskbarRect,
  position: TaskbarPosition,
  extraHeight: number
): TaskbarRect {
  const extra = Math.max(0, Math.round(extraHeight))
  if (extra === 0) {
    return rect
  }
  if (position === 'top') {
    return { ...rect, height: rect.height + extra }
  }
  return { ...rect, y: rect.y - extra, height: rect.height + extra }
}
