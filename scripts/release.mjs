/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export function expectedTag(version) {
  return `v${version}`
}

export function tagMatchesVersion(tag, version) {
  return tag === expectedTag(version)
}

export function assertTagMatchesVersion(tag, version) {
  if (!tagMatchesVersion(tag, version)) {
    throw new Error(
      `Release tag ${tag} does not match package.json version ${version}. Expected ${expectedTag(version)}.`
    )
  }
}

function runCheck() {
  const packageJson = JSON.parse(readFileSync('package.json', 'utf8'))
  const tag = process.env['GITHUB_REF_NAME'] ?? process.argv[3] ?? ''
  if (!tag) {
    throw new Error(
      'Set GITHUB_REF_NAME or pass the tag, for example: node scripts/release.mjs --check v1.0.0'
    )
  }
  assertTagMatchesVersion(tag, packageJson.version)
  console.log(`Release tag ${tag} matches package.json version ${packageJson.version}.`)
}

const invokedPath = process.argv[1] ? pathToFileURL(process.argv[1]).href : ''
if (import.meta.url === invokedPath) {
  if (process.argv[2] === '--check') {
    runCheck()
  } else {
    console.log('Usage: node scripts/release.mjs --check [tag]')
    process.exitCode = 1
  }
}
