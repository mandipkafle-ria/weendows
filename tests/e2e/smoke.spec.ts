import { existsSync } from 'node:fs'
import { join } from 'node:path'
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page
} from '@playwright/test'

const executable = join(process.cwd(), 'release', 'win-unpacked', 'Weendows.exe')

function processIsRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function settingsWindow(app: ElectronApplication): Promise<Page> {
  let found: Page | undefined
  await expect
    .poll(
      async () => {
        found = app.windows().find((window) => window.url().includes('settings'))
        return found !== undefined
      },
      { timeout: 15_000 }
    )
    .toBe(true)
  if (!found) {
    throw new Error('The Settings window never opened.')
  }
  return found
}

test('packaged app starts, passes the native check and quits', async () => {
  test.skip(!existsSync(executable), 'Run npm run dist:dir before the packaged smoke test.')

  const app = await electron.launch({ executablePath: executable })
  try {
    const page = await settingsWindow(app)
    await expect(page).toHaveTitle('Weendows Settings')

    const skip = page.getByRole('button', { name: 'Skip for now' })
    if (await skip.isVisible().catch(() => false)) {
      await skip.click()
    }

    await page.getByRole('tab', { name: 'About' }).click()
    await page.getByRole('button', { name: 'Run native check' }).click()
    await expect(page.getByText('PASS')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText(/Progman handle:/)).toBeVisible()

    const pid = app.process().pid
    if (!pid) {
      test.skip(true, 'Could not read the packaged process id.')
      return
    }
    await app.close()
    await expect.poll(() => processIsRunning(pid), { timeout: 15_000 }).toBe(false)
  } finally {
    try {
      if (app.process()?.exitCode === null) {
        await app.close().catch(() => undefined)
      }
    } catch {
      // The packaged process is already gone.
    }
  }
})
