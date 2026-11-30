import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { resourcePathFor } from '../../src/shared/resource-path'

describe('resourcePathFor', () => {
  it('reads from resources next to the packaged executable', () => {
    expect(
      resourcePathFor(
        {
          packaged: true,
          resourcesPath: 'C:\\Program Files\\Weendows\\resources',
          appPath: 'C:\\Program Files\\Weendows\\resources\\app.asar'
        },
        'builtin-widgets',
        'clock',
        'index.html'
      )
    ).toBe(
      join('C:\\Program Files\\Weendows\\resources', 'builtin-widgets', 'clock', 'index.html')
    )
  })

  it('reads from the repository resources folder in development', () => {
    expect(
      resourcePathFor(
        {
          packaged: false,
          resourcesPath: 'C:\\Program Files\\Weendows\\resources',
          appPath: 'C:\\src\\Weendows'
        },
        'fonts',
        'DotGothic16-Regular.woff2'
      )
    ).toBe(join('C:\\src\\Weendows', 'resources', 'fonts', 'DotGothic16-Regular.woff2'))
  })
})
