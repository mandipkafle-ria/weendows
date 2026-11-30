import { describe, expect, it } from 'vitest'
import { allowPrerelease, updaterPolicy } from '../../src/main/services/updater-policy'

describe('updaterPolicy', () => {
  it('never checks from a development build', () => {
    expect(updaterPolicy({ packaged: false, portable: false, enabled: true })).toEqual({
      allowed: false,
      reason: 'development'
    })
  })

  it('never checks from the portable build', () => {
    expect(updaterPolicy({ packaged: true, portable: true, enabled: true })).toEqual({
      allowed: false,
      reason: 'portable'
    })
  })

  it('obeys the Check for updates switch', () => {
    expect(updaterPolicy({ packaged: true, portable: false, enabled: false })).toEqual({
      allowed: false,
      reason: 'disabled'
    })
  })

  it('allows an installed build with the switch on', () => {
    expect(updaterPolicy({ packaged: true, portable: false, enabled: true })).toEqual({
      allowed: true,
      reason: null
    })
  })
})

describe('allowPrerelease', () => {
  it('lets an RC build find RC updates', () => {
    expect(allowPrerelease('1.0.0-rc.1')).toBe(true)
  })

  it('keeps a stable build on the stable channel', () => {
    expect(allowPrerelease('1.0.0')).toBe(false)
    expect(allowPrerelease('1.2.3')).toBe(false)
  })
})
