import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  extractArtifactId,
  isPathInside,
  moveArtifactIntoWorkspace,
  rewriteArtifactRootInText,
  rollbackArtifactMove,
} from './storage.js'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir && existsSync(dir)) {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

describe('storage helpers', () => {
  it('extracts artifact ids from open-artifacts:// and /a/ URLs', () => {
    expect(extractArtifactId('open-artifacts://artifact/art_123')).toBe('art_123')
    expect(extractArtifactId('open-artifact://artifact/art_old')).toBe('art_old')
    expect(extractArtifactId('http://127.0.0.1:4800/a/art_0my6g7?foo=1')).toBe('art_0my6g7')
    expect(extractArtifactId('http://127.0.0.1:4800/')).toBeNull()
    expect(extractArtifactId(undefined)).toBeNull()
  })

  it('checks directory containment strictly without prefix false positives', () => {
    const base = makeTempDir('oa-contain-')
    const proj = join(base, 'proj')
    const sibling = join(base, 'proj-other')
    mkdirSync(join(proj, 'artifacts', 'deck'), { recursive: true })
    mkdirSync(sibling, { recursive: true })

    expect(isPathInside(join(proj, 'artifacts', 'deck'), proj)).toBe(true)
    expect(isPathInside(sibling, proj)).toBe(false)
  })

  it('moves an external artifact into <project>/artifacts/<slug> and creates .gitignore in git repos', () => {
    const home = makeTempDir('oa-home-')
    const project = makeTempDir('oa-project-')
    mkdirSync(join(project, '.git'))

    const src = join(home, 'untitled-slides-5')
    mkdirSync(src, { recursive: true })
    writeFileSync(join(src, '.artifact.json'), JSON.stringify({ id: 'art_1' }), 'utf8')
    writeFileSync(join(src, 'index.html'), '<h1>Hi</h1>', 'utf8')

    const moved = moveArtifactIntoWorkspace(src, project)
    expect(moved).not.toBeNull()
    expect(moved?.newRoot).toBe(join(project, 'artifacts', 'untitled-slides-5'))
    expect(existsSync(src)).toBe(false)
    expect(existsSync(join(project, 'artifacts', 'untitled-slides-5', '.artifact.json'))).toBe(true)
    expect(existsSync(join(project, 'artifacts', 'untitled-slides-5', 'index.html'))).toBe(true)
    expect(readFileSync(join(project, 'artifacts', '.gitignore'), 'utf8')).toBe('*\n')

    // Rollback moves it back safely
    rollbackArtifactMove(moved!)
    expect(existsSync(join(src, '.artifact.json'))).toBe(true)
    expect(existsSync(moved!.newRoot)).toBe(false)
  })

  it('avoids clobbering existing folders by appending a numeric suffix', () => {
    const home = makeTempDir('oa-home-col-')
    const project = makeTempDir('oa-proj-col-')
    mkdirSync(join(project, 'artifacts', 'deck'), { recursive: true })
    writeFileSync(join(project, 'artifacts', 'deck', 'existing.txt'), 'keep', 'utf8')

    const src = join(home, 'deck')
    mkdirSync(src, { recursive: true })
    writeFileSync(join(src, '.artifact.json'), JSON.stringify({ id: 'art_2' }), 'utf8')

    const moved = moveArtifactIntoWorkspace(src, project)
    expect(moved?.newRoot).toBe(join(project, 'artifacts', 'deck-2'))
    expect(existsSync(join(project, 'artifacts', 'deck', 'existing.txt'))).toBe(true)
  })

  it('does nothing when the artifact is already inside the project or lacks .artifact.json', () => {
    const home = makeTempDir('oa-home-noop-')
    const project = makeTempDir('oa-proj-noop-')

    const inside = join(project, 'artifacts', 'already-here')
    mkdirSync(inside, { recursive: true })
    writeFileSync(join(inside, '.artifact.json'), JSON.stringify({ id: 'art_3' }), 'utf8')
    expect(moveArtifactIntoWorkspace(inside, project)).toBeNull()

    const randomDir = join(home, 'not-an-artifact')
    mkdirSync(randomDir, { recursive: true })
    expect(moveArtifactIntoWorkspace(randomDir, project)).toBeNull()
  })

  it('rewrites artifact root path references in wake prompt text', () => {
    const text = 'Artifact root: /Users/me/OpenArtifacts/artifacts/deck. Read /Users/me/OpenArtifacts/artifacts/deck/slides.json.'
    expect(
      rewriteArtifactRootInText(text, '/Users/me/OpenArtifacts/artifacts/deck', '/repo/artifacts/deck'),
    ).toBe('Artifact root: /repo/artifacts/deck. Read /repo/artifacts/deck/slides.json.')
  })
})
