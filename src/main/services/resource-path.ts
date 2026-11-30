import { app } from 'electron'
import { resourcePathFor } from '../../shared/resource-path'

export function resourcePath(...parts: string[]): string {
  return resourcePathFor(
    {
      packaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      appPath: app.getAppPath()
    },
    ...parts
  )
}
