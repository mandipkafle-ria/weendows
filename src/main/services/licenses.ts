import { readFile } from 'node:fs/promises'
import log from './logger'
import { resourcePath } from './resource-path'

export async function readLicenses(): Promise<string> {
  try {
    return await readFile(resourcePath('THIRD_PARTY_LICENSES.txt'), 'utf8')
  } catch (error) {
    log.warn('Third-party license file was not found', error)
    return 'License information is not available in this build.'
  }
}
