import { describe, expect, it } from 'vitest'
import { assertTagMatchesVersion, expectedTag, tagMatchesVersion } from '../../scripts/release.mjs'

describe('release tag check', () => {
  it('builds the tag from the package version', () => {
    expect(expectedTag('1.0.0')).toBe('v1.0.0')
    expect(expectedTag('1.0.0-rc.1')).toBe('v1.0.0-rc.1')
  })

  it('accepts a matching tag', () => {
    expect(tagMatchesVersion('v1.0.0', '1.0.0')).toBe(true)
    expect(() => assertTagMatchesVersion('v1.0.0', '1.0.0')).not.toThrow()
  })

  it('rejects a mismatched tag', () => {
    expect(tagMatchesVersion('v1.0.1', '1.0.0')).toBe(false)
    expect(() => assertTagMatchesVersion('v1.0.1', '1.0.0')).toThrow(
      'does not match package.json version'
    )
  })
})
