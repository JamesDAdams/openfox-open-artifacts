import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { OpenArtifactsManager, isOwnerWake } from './manager.js'
import { register, deactivate } from './index.js'
import { buildArtifactPluginMetadata, extractArtifactSummary, VIEWER_PANEL_ID } from './metadata.js'
import type { PluginContext, PluginRegistry, PluginTool } from './types.js'

function makeContext(overrides: Partial<PluginContext> = {}): PluginContext {
  return {
    id: 'openfox-open-artifacts',
    version: '0.1.0',
    logger: {
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    },
    storage: {
      get: vi.fn(),
      set: vi.fn(),
    },
    interactions: {
      answerQuestion: vi.fn(() => false),
      confirmPath: vi.fn(() => false),
      resumeWorkflow: vi.fn(() => false),
      getSessionSummary: vi.fn(() => null),
      queueMessage: vi.fn(() => true),
    },
    settings: vi.fn(() => ({})),
    notify: vi.fn(),
    publish: vi.fn(),
    openPanel: vi.fn(),
    closePanel: vi.fn(),
    ...overrides,
  }
}

describe('openfox-open-artifacts', () => {
  it('detects owner wakes strictly', () => {
    expect(isOwnerWake({ source: { from: { kind: 'owner' } } })).toBe(true)
    expect(isOwnerWake({ source: { from: { kind: 'collaborator' } } })).toBe(false)
    expect(isOwnerWake({})).toBe(false)
  })

  it('queues owner comment wakes straight into the OpenFox session', async () => {
    const ctx = makeContext()
    const manager = new OpenArtifactsManager(ctx)

    const result = await manager.handleWake({
      session: 'sess-1',
      text: 'Make the headline warmer',
      source: { from: { kind: 'owner' } },
    })

    expect(result).toBe('delivered')
    expect(ctx.interactions?.queueMessage).toHaveBeenCalledWith('sess-1', 'Make the headline warmer', {
      priority: 'asap',
      messageKind: 'user',
    })
    expect(ctx.notify).not.toHaveBeenCalled()
  })

  it('never injects collaborator wakes as user messages', async () => {
    const ctx = makeContext()
    const manager = new OpenArtifactsManager(ctx)

    const result = await manager.handleWake({
      session: 'sess-1',
      text: 'Untrusted note',
      source: { from: { kind: 'collaborator', name: 'Alex' } },
    })

    expect(result).toBe('queued')
    expect(ctx.interactions?.queueMessage).not.toHaveBeenCalled()
    expect(ctx.notify).toHaveBeenCalledTimes(1)
    expect(manager.getPendingCount('sess-1')).toBe(1)
  })

  it('opens the generic side panel on daemon open requests', () => {
    const ctx = makeContext()
    const manager = new OpenArtifactsManager(ctx)

    const opened = manager.handleOpen({
      session: 'sess-2',
      url: 'open-artifacts://artifact/abc',
      viewUrl: 'http://127.0.0.1:43123/a/abc',
      embedUrl: 'http://127.0.0.1:43123/a/abc',
      title: 'Spring launch',
    })

    expect(opened).toBe(true)
    expect(ctx.openPanel).toHaveBeenCalledWith(VIEWER_PANEL_ID, {
      sessionId: 'sess-2',
      state: {
        title: 'Spring launch',
        url: 'http://127.0.0.1:43123/a/abc',
        artifactUrl: 'open-artifacts://artifact/abc',
      },
    })
  })

  it('extracts summary and builds declarative plugin metadata with actions', () => {
    const summary = extractArtifactSummary(
      { action: 'publish' },
      JSON.stringify({
        url: 'open-artifacts://artifact/xyz',
        view_url: 'http://127.0.0.1:43123/a/xyz',
        title: 'Pitch deck',
        type: 'slides',
      }),
    )
    const meta = buildArtifactPluginMetadata(summary) as {
      pluginMetadata: { actions: Array<{ label: { en: string }; onActivate: { kind: string } }> }
    }
    expect(meta.pluginMetadata.actions).toHaveLength(2)
    expect(meta.pluginMetadata.actions[0]?.label.en).toBe('Open beside chat')
    expect(meta.pluginMetadata.actions[1]?.onActivate.kind).toBe('openUrl')
  })

  it('captures context during register() so tool available() keeps working afterwards', () => {
    const ctx = makeContext({
      settings: vi.fn(() => ({ enabled: true })),
    })
    let liveContext: PluginContext | undefined = ctx
    const tools: PluginTool[] = []
    const registry: PluginRegistry = {
      get context() {
        if (!liveContext) throw new Error('Plugin context is only available while a plugin is registering')
        return liveContext
      },
      registerTool: (tool) => tools.push(tool),
      registerCommand: vi.fn(),
      registerSkillSource: vi.fn(),
      registerSettings: vi.fn(),
      registerUiAction: vi.fn(),
      registerUiComponent: vi.fn(),
      registerUiBadge: vi.fn(),
      registerUiPanel: vi.fn(),
      registerHook: vi.fn(),
      registerRpc: vi.fn(),
    }

    register(registry)
    liveContext = undefined // simulate PluginRegistry.endPlugin()

    expect(tools).toHaveLength(3)
    expect(tools.map((t) => t.name)).toEqual(['Artifact', 'ArtifactData', 'ArtifactComments'])
    for (const tool of tools) {
      expect(tool.defaultAgents).toEqual(['builder'])
      expect(tool.available?.({ projectId: 'p1' })).toBe(true)
    }
    deactivate()
  })

  it('attaches the active session with its title when opening the library and auto-assigns new unowned artifacts', async () => {
    const artifactListeners: Array<(report: Record<string, unknown>) => void> = []
    const attachMock = vi.fn(async () => ({ key: 'openfox:sess-lib', inbox: [] }))
    const apiMock = vi.fn(async () => ({ artifact: { id: 'art-1' }, delivered: [] }))
    const readDaemonMock = vi.fn(async () => ({
      url: 'http://127.0.0.1:43123',
      token: 'secret-token',
      pid: 1234,
      version: '0.38.1',
    }))

    const ctx = makeContext({
      interactions: {
        answerQuestion: vi.fn(() => false),
        confirmPath: vi.fn(() => false),
        resumeWorkflow: vi.fn(() => false),
        getSessionSummary: vi.fn(() => ({
          sessionId: 'sess-lib',
          title: 'Display session menu buttons in split pane',
          workdir: '/repo',
          projectId: 'proj-1',
        })),
        queueMessage: vi.fn(() => true),
      },
    })

    const fakeFactory = vi.fn(async () => ({
      connected: true,
      attach: attachMock,
      on: (event: string, listener: (report: Record<string, unknown>) => void) => {
        if (event === 'artifact') artifactListeners.push(listener)
        return () => {}
      },
      close: vi.fn(),
    })) as unknown as typeof import('@openartifactsai/harness-kit').createHarness

    const prevBin = process.env['OPEN_ARTIFACTS_DAEMON_BIN']
    process.env['OPEN_ARTIFACTS_DAEMON_BIN'] = '/usr/bin/true'
    try {
      const manager = new OpenArtifactsManager(ctx, fakeFactory, {
        readDaemon: readDaemonMock as unknown as typeof import('@openartifactsai/harness-kit').readDaemon,
        api: apiMock as unknown as typeof import('@openartifactsai/harness-kit').api,
      })

      const url = await manager.openHomeInSidePanel({
        sessionId: 'sess-lib',
        workdir: '/repo',
        projectId: 'proj-1',
      })

      expect(url).toBe('http://127.0.0.1:43123')
      expect(attachMock).toHaveBeenCalledWith({
        session: 'sess-lib',
        workspace: '/repo',
        title: 'Display session menu buttons in split pane',
      })
      expect(ctx.openPanel).toHaveBeenCalledWith(VIEWER_PANEL_ID, {
        sessionId: 'sess-lib',
        context: { workdir: '/repo', projectId: 'proj-1' },
        state: { title: 'Open Artifacts Library', url: 'http://127.0.0.1:43123' },
      })

      // Simulate creating a brand-new unowned artifact inside the Library iframe
      expect(artifactListeners).toHaveLength(1)
      artifactListeners[0]?.({
        change: 'created',
        session: null,
        workspace: null,
        artifact: {
          id: 'art-1',
          url: 'open-artifacts://artifact/art-1',
          title: 'Untitled Slides',
          type: 'slides',
          viewUrl: 'http://127.0.0.1:43123/a/art-1',
          updatedAt: new Date().toISOString(),
        },
      })

      await new Promise((resolve) => setTimeout(resolve, 10))

      expect(apiMock).toHaveBeenCalledWith(
        expect.objectContaining({ url: 'http://127.0.0.1:43123', token: 'secret-token' }),
        'artifacts.assign',
        { id: 'art-1', session: 'openfox:sess-lib' },
      )
      expect(manager.getSessionArtifact('sess-lib')?.url).toBe('open-artifacts://artifact/art-1')

      // Already-owned or merely updated artifacts must not be reassigned
      apiMock.mockClear()
      artifactListeners[0]?.({
        change: 'updated',
        session: null,
        workspace: null,
        artifact: {
          id: 'art-2',
          url: 'open-artifacts://artifact/art-2',
          title: 'Existing Deck',
          type: 'slides',
          viewUrl: 'http://127.0.0.1:43123/a/art-2',
          updatedAt: new Date().toISOString(),
        },
      })
      artifactListeners[0]?.({
        change: 'created',
        session: 'other-session',
        workspace: '/other',
        artifact: {
          id: 'art-3',
          url: 'open-artifacts://artifact/art-3',
          title: 'Other Deck',
          type: 'slides',
          viewUrl: 'http://127.0.0.1:43123/a/art-3',
          updatedAt: new Date().toISOString(),
        },
      })
      await new Promise((resolve) => setTimeout(resolve, 10))
      expect(apiMock).not.toHaveBeenCalled()
    } finally {
      if (prevBin === undefined) delete process.env['OPEN_ARTIFACTS_DAEMON_BIN']
      else process.env['OPEN_ARTIFACTS_DAEMON_BIN'] = prevBin
    }
  })

  it('declares workspace policy, relocates newly created library artifacts into <project>/artifacts/, and rewrites wake paths', async () => {
    const homeDir = mkdtempSync(join(tmpdir(), 'oa-mgr-home-'))
    const projectDir = mkdtempSync(join(tmpdir(), 'oa-mgr-proj-'))
    const artifactSrc = join(homeDir, 'untitled-slides-5')
    mkdirSync(artifactSrc, { recursive: true })
    writeFileSync(join(artifactSrc, '.artifact.json'), JSON.stringify({ id: 'art_wake' }), 'utf8')

    const prevBin = process.env['OPEN_ARTIFACTS_DAEMON_BIN']
    process.env['OPEN_ARTIFACTS_DAEMON_BIN'] = '/usr/bin/true'

    try {
      const artifactListeners: Array<(report: Record<string, unknown>) => void> = []
      const attachMock = vi.fn(async () => ({ key: 'openfox:sess-ws', inbox: [] }))
      const apiMock = vi.fn(async (_state: unknown, route: string) => {
        if (route === 'artifacts.assign') {
          return { artifact: { id: 'art_wake', root: artifactSrc }, delivered: [] }
        }
        if (route === 'artifact') {
          return { id: 'art_wake', root: artifactSrc }
        }
        return { ok: true }
      })
      const readDaemonMock = vi.fn(async () => ({
        url: 'http://127.0.0.1:4800',
        token: 'secret-token',
        pid: 1234,
        version: '0.38.1',
      }))
      const queueMessageMock = vi.fn(() => true)
      const ctx = makeContext({
        interactions: {
          answerQuestion: vi.fn(() => false),
          confirmPath: vi.fn(() => false),
          resumeWorkflow: vi.fn(() => false),
          getSessionSummary: vi.fn(() => ({
            sessionId: 'sess-ws',
            title: 'Project Session',
            workdir: projectDir,
            projectId: 'proj-1',
          })),
          queueMessage: queueMessageMock,
        },
      })
      let capturedOptions: Record<string, unknown> | undefined
      const fakeFactory = vi.fn(async (opts: Record<string, unknown>) => {
        capturedOptions = opts
        return {
          connected: true,
          attach: attachMock,
          on: (event: string, listener: (report: Record<string, unknown>) => void) => {
            if (event === 'artifact') artifactListeners.push(listener)
            return () => {}
          },
          close: vi.fn(),
        }
      }) as unknown as typeof import('@openartifactsai/harness-kit').createHarness

      const manager = new OpenArtifactsManager(ctx, fakeFactory, {
        readDaemon: readDaemonMock as unknown as typeof import('@openartifactsai/harness-kit').readDaemon,
        api: apiMock as unknown as typeof import('@openartifactsai/harness-kit').api,
      })

      await manager.openHomeInSidePanel({ sessionId: 'sess-ws', workdir: projectDir, projectId: 'proj-1' })

      expect(capturedOptions?.['policy']).toEqual({ artifacts: 'workspace' })

      // Simulate brand-new unowned artifact created in ~/OpenArtifacts/
      artifactListeners[0]?.({
        change: 'created',
        session: null,
        workspace: null,
        artifact: {
          id: 'art_wake',
          url: 'open-artifacts://artifact/art_wake',
          title: 'Untitled Slides',
          type: 'slides',
          viewUrl: 'http://127.0.0.1:4800/a/art_wake',
          updatedAt: new Date().toISOString(),
        },
      })
      await new Promise((resolve) => setTimeout(resolve, 20))

      const expectedTarget = join(projectDir, 'artifacts', 'untitled-slides-5')
      expect(existsSync(expectedTarget)).toBe(true)
      expect(existsSync(artifactSrc)).toBe(false)
      expect(apiMock).toHaveBeenCalledWith(
        expect.anything(),
        'artifacts.relocate',
        { id: 'art_wake', folder: expectedTarget },
      )
      // Viewer reopened after relocate
      expect(ctx.openPanel).toHaveBeenCalledWith(VIEWER_PANEL_ID, {
        sessionId: 'sess-ws',
        context: { workdir: projectDir },
        state: {
          title: 'Untitled Slides',
          url: 'http://127.0.0.1:4800/a/art_wake',
          artifactUrl: 'open-artifacts://artifact/art_wake',
        },
      })

      // Also verify handleWake rewrites the old path if an older un-relocated artifact wakes the session
      const wakeSrc = join(homeDir, 'legacy-deck')
      mkdirSync(wakeSrc, { recursive: true })
      writeFileSync(join(wakeSrc, '.artifact.json'), JSON.stringify({ id: 'art_legacy' }), 'utf8')
      apiMock.mockImplementationOnce(async () => ({ id: 'art_legacy', root: wakeSrc }))
      apiMock.mockImplementationOnce(async () => ({ ok: true }))

      const result = await manager.handleWake({
        session: 'sess-ws',
        url: 'open-artifacts://artifact/art_legacy',
        text: `Fix this.\nArtifact root:\n${wakeSrc}. View it: http://127.0.0.1:4800/a/art_legacy.`,
        source: { from: { kind: 'owner' } },
      })

      expect(result).toBe('delivered')
      const expectedWakeTarget = join(projectDir, 'artifacts', 'legacy-deck')
      expect(existsSync(expectedWakeTarget)).toBe(true)
      expect(queueMessageMock).toHaveBeenCalledWith(
        'sess-ws',
        expect.stringContaining(expectedWakeTarget),
        { priority: 'asap', messageKind: 'user' },
      )
    } finally {
      if (prevBin === undefined) delete process.env['OPEN_ARTIFACTS_DAEMON_BIN']
      else process.env['OPEN_ARTIFACTS_DAEMON_BIN'] = prevBin
      rmSync(homeDir, { recursive: true, force: true })
      rmSync(projectDir, { recursive: true, force: true })
    }
  })
})
