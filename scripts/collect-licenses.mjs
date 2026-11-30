/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const licenseFiles = [
  'LICENSE',
  'LICENSE.txt',
  'LICENSE.md',
  'license',
  'license.txt',
  'LICENSE-MIT'
]
const extraPackages = ['electron', 'react', 'react-dom', 'scheduler']

async function readIfPresent(file) {
  try {
    return await readFile(file, 'utf8')
  } catch {
    return null
  }
}

async function readPackageLicense(packageName, directory, licenseHint) {
  const entry = await readIfPresent(join(directory, 'package.json'))
  const metadata = entry ? JSON.parse(entry.replace(/^\uFEFF/, '')) : {}
  const license = metadata.license ?? licenseHint ?? 'unknown'
  for (const fileName of licenseFiles) {
    const text = await readIfPresent(join(directory, fileName))
    if (text) {
      return { text: text.trim(), license }
    }
  }
  const nested = await readdir(directory).catch(() => [])
  for (const fileName of nested) {
    if (/^licen[cs]e/i.test(fileName) && !licenseFiles.includes(fileName)) {
      const text = await readIfPresent(join(directory, fileName))
      if (text) {
        return { text: text.trim(), license }
      }
    }
  }
  return {
    text: `${packageName} declares the ${license} license in package.json.`,
    license
  }
}

function packageNameFromPath(path) {
  const marker = 'node_modules/'
  const index = path.lastIndexOf(marker)
  return index === -1 ? path : path.slice(index + marker.length)
}

const lock = JSON.parse((await readFile('package-lock.json', 'utf8')).replace(/^\uFEFF/, ''))
const packageJson = JSON.parse((await readFile('package.json', 'utf8')).replace(/^\uFEFF/, ''))
const candidates = new Map()

for (const [path, entry] of Object.entries(lock.packages ?? {})) {
  if (!path || entry.dev === true || entry.link === true || !path.includes('node_modules/')) {
    continue
  }
  const name = packageNameFromPath(path)
  candidates.set(path, { name, license: entry.license })
}
for (const name of [...Object.keys(packageJson.dependencies ?? {}), ...extraPackages]) {
  const directory = join('node_modules', name)
  if (!candidates.has(directory)) {
    candidates.set(directory, { name, license: undefined })
  }
}

const sections = [
  'Weendows third-party licenses',
  '==============================',
  '',
  'Weendows itself is licensed under the MIT License (see LICENSE).',
  '',
  'Electron and Chromium license files are also included next to the installed app',
  '(LICENSE.electron.txt and LICENSES.chromium.html).',
  ''
]

const ordered = [...candidates.entries()].sort(([a], [b]) => a.localeCompare(b))
for (const [directory, { name, license: licenseHint }] of ordered) {
  const { text, license } = await readPackageLicense(name, directory, licenseHint)
  const title = `${name} (${license})`
  sections.push(title, '-'.repeat(title.length), text, '')
}

sections.push(
  'DotGothic16 font (SIL OFL 1.1)',
  '-----------------------------',
  (await readFile(join('resources', 'fonts', 'OFL.txt'), 'utf8')).trim(),
  ''
)

await writeFile(join('resources', 'THIRD_PARTY_LICENSES.txt'), sections.join('\n'), 'utf8')
console.log(`Wrote resources/THIRD_PARTY_LICENSES.txt (${ordered.length} packages plus the font)`)
