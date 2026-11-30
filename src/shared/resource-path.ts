import { join } from 'node:path'

export interface ResourcePathContext {
  packaged: boolean
  resourcesPath: string
  appPath: string
}

/**
 * Packaged builds put built-in widgets, fonts, cursors and licenses next to the
 * executable. Development builds read them from the repository's resources folder.
 */
export function resourcePathFor(context: ResourcePathContext, ...parts: string[]): string {
  return context.packaged
    ? join(context.resourcesPath, ...parts)
    : join(context.appPath, 'resources', ...parts)
}
