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
})
