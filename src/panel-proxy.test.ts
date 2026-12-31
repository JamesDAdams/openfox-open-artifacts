import { describe, expect, it, vi } from 'vitest'
import { register, deactivate } from './index.js'
import { LIBRARY_PANEL_ID, VIEWER_PANEL_ID } from './metadata.js'
import type { PluginContext, PluginRegistry, PluginUiPanel } from './types.js'

function makeContext(): PluginContext {
  return {
    id: 'openfox-open-artifacts',
    version: '0.1.2',
    logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    storage: { get: vi.fn(), set: vi.fn() },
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
  }
}

function registerPanels(): PluginUiPanel[] {
  const panels: PluginUiPanel[] = []
  const registry: PluginRegistry = {
    context: makeContext(),
    registerTool: vi.fn(),
    registerCommand: vi.fn(),
    registerSkillSource: vi.fn(),
    registerSettings: vi.fn(),
    registerUiAction: vi.fn(),
    registerUiComponent: vi.fn(),
    registerUiBadge: vi.fn(),
    registerUiPanel: (panel) => panels.push(panel),
    registerHook: vi.fn(),
    registerRpc: vi.fn(),
  }
  register(registry)
  return panels
}

describe('viewer panel proxy policy', () => {
  it('declares the daemon API namespace and its own loopback names', () => {
    const panels = registerPanels()
    const viewer = panels.find((panel) => panel.id === VIEWER_PANEL_ID)
    expect(viewer?.kind).toBe('iframe')
    expect(viewer?.proxy).toEqual({
      apiPrefixes: ['/api/open-artifacts.'],
      hostPatterns: ['*.type.localhost', '*.frame.localhost'],
      sameOriginWrites: true,
    })
    deactivate()
  })

  it('declares no relay policy on the declarative library panel', () => {
    const panels = registerPanels()
    const library = panels.find((panel) => panel.id === LIBRARY_PANEL_ID)
    expect(library?.kind).toBe('declarative')
    expect(library?.proxy).toBeUndefined()
    deactivate()
  })
})
