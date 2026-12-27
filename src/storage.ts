import { cpSync, existsSync, mkdirSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, isAbsolute, join, relative, resolve } from 'node:path'

export interface RelocatedFolder {
  oldRoot: string
  newRoot: string
}

function canonicalPath(path: string): string {
  const abs = resolve(path)
  try {
    return realpathSync(abs)
  } catch {
    return abs
  }
}

export function isPathInside(candidate: string, parentDir: string): boolean {
  const rel = relative(canonicalPath(parentDir), canonicalPath(candidate))
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

export function extractArtifactId(url: string | undefined): string | null {
  if (!url) return null
  const trimmed = url.trim()
  const schemeMatch = /^open-artifacts?:\/\/artifact\/([^/?#]+)/i.exec(trimmed)
  if (schemeMatch?.[1]) return decodeURIComponent(schemeMatch[1])
  const httpMatch = /\/a\/([^/?#]+)/.exec(trimmed)
  if (httpMatch?.[1]) return decodeURIComponent(httpMatch[1])
  return null
}

function uniqueArtifactDir(parentDir: string, rawSlug: string): string {
  const slug = rawSlug.trim() || 'artifact'
  let candidate = join(parentDir, slug)
  for (let i = 2; existsSync(candidate) && readdirSync(candidate).length > 0; i++) {
    candidate = join(parentDir, `${slug}-${i}`)
  }
  return candidate
}

/**
 * Move an artifact folder located outside `workdir` into `<workdir>/artifacts/<slug>`.
 * Returns `null` when the folder is already inside `workdir` or is not a valid artifact directory.
 */
export function moveArtifactIntoWorkspace(
  sourceRoot: string | undefined,
  workdir: string | undefined,
  artifactsDirName = 'artifacts',
): RelocatedFolder | null {
  if (!sourceRoot?.trim() || !workdir?.trim()) return null

  const resolvedSource = resolve(sourceRoot)
  const resolvedWorkdir = resolve(workdir)

  if (isPathInside(resolvedSource, resolvedWorkdir)) return null
  if (!existsSync(resolvedSource)) return null
  if (!existsSync(join(resolvedSource, '.artifact.json'))) return null

  const targetParent = join(resolvedWorkdir, artifactsDirName)
  mkdirSync(targetParent, { recursive: true })

  // Mirror Open Artifacts' own behavior: keep generated artifacts out of git status by default.
  const gitMarker = join(resolvedWorkdir, '.git')
  const gitignorePath = join(targetParent, '.gitignore')
  if (existsSync(gitMarker) && !existsSync(gitignorePath)) {
    writeFileSync(gitignorePath, '*\n', 'utf8')
  }

  const targetRoot = uniqueArtifactDir(targetParent, basename(resolvedSource))

  try {
    renameSync(resolvedSource, targetRoot)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | undefined)?.code
    if (code !== 'EXDEV') throw error
    cpSync(resolvedSource, targetRoot, { recursive: true })
    if (!existsSync(join(targetRoot, '.artifact.json'))) {
      throw new Error(`Failed to verify copied artifact at ${targetRoot}`)
    }
    rmSync(resolvedSource, { recursive: true, force: true })
  }

  return { oldRoot: resolvedSource, newRoot: targetRoot }
}

/**
 * Best-effort rollback if the daemon refuses `artifacts.relocate` after a folder move.
 */
export function rollbackArtifactMove(moved: RelocatedFolder): void {
  if (!existsSync(moved.newRoot) || existsSync(moved.oldRoot)) return
  try {
    renameSync(moved.newRoot, moved.oldRoot)
  } catch {
    try {
      cpSync(moved.newRoot, moved.oldRoot, { recursive: true })
      rmSync(moved.newRoot, { recursive: true, force: true })
    } catch {
      // Leave files at newRoot so nothing is lost
    }
  }
}

/**
 * Replace occurrences of an old artifact root path in wake prompt text.
 */
export function rewriteArtifactRootInText(text: string, oldRoot: string, newRoot: string): string {
  if (!text || !oldRoot || !newRoot || oldRoot === newRoot) return text
  const resolvedOld = resolve(oldRoot)
  let updated = text.replaceAll(oldRoot, newRoot)
  if (resolvedOld !== oldRoot) {
    updated = updated.replaceAll(resolvedOld, newRoot)
  }
  return updated
}
