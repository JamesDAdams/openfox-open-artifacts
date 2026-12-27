import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname } from 'node:path'
import { runtimeInfo } from '@openartifactsai/harness-kit'

export interface ResolvedRuntime {
  dir: string
  version: string
}

/**
 * Locate the Open Artifacts runtime carried by this plugin (`@openartifactsai/cli`)
 * or an explicit override directory from plugin settings.
 * Returns `undefined` when `OPEN_ARTIFACTS_DAEMON_BIN` is set or no runtime is found.
 */
export function resolvePluginRuntime(overrideDir?: string): ResolvedRuntime | undefined {
  const candidates: string[] = []
  if (overrideDir && overrideDir.trim() && existsSync(overrideDir.trim())) {
    candidates.push(overrideDir.trim())
  }
  try {
    const req = createRequire(import.meta.url)
    candidates.push(dirname(req.resolve('@openartifactsai/cli/package.json')))
  } catch {
    // Dependency not resolved in this context
  }

  for (const dir of candidates) {
    const info = runtimeInfo(dir)
    if (info?.version) {
      return { dir, version: info.version }
    }
  }
  return undefined
}

export function parseOriginsList(raw: unknown): string[] {
  const fallback = [
    'http://localhost:10369',
    'http://127.0.0.1:10369',
    'http://localhost:10370',
    'http://127.0.0.1:10370',
    'http://localhost:10371',
    'http://127.0.0.1:10371',
    'http://localhost:10469',
    'http://127.0.0.1:10469',
    'http://localhost:10470',
    'http://127.0.0.1:10470',
    'http://localhost:10471',
    'http://127.0.0.1:10471',
  ]
  if (typeof raw !== 'string' || !raw.trim()) return fallback
  const parsed = raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.startsWith('http://') || item.startsWith('https://'))
  return parsed.length > 0 ? Array.from(new Set(parsed)) : fallback
}
