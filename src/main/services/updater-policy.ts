export interface UpdaterPolicyInput {
  packaged: boolean
  portable: boolean
  enabled: boolean
}

export type UpdaterPolicyReason = 'development' | 'portable' | 'disabled' | null

export interface UpdaterPolicyResult {
  allowed: boolean
  reason: UpdaterPolicyReason
}

export function updaterPolicy(input: UpdaterPolicyInput): UpdaterPolicyResult {
  if (!input.packaged) {
    return { allowed: false, reason: 'development' }
  }
  if (input.portable) {
    return { allowed: false, reason: 'portable' }
  }
  if (!input.enabled) {
    return { allowed: false, reason: 'disabled' }
  }
  return { allowed: true, reason: null }
}

export function allowPrerelease(currentVersion: string): boolean {
  return currentVersion.includes('-')
}
