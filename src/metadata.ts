import type { PluginActivation } from './types.js'

export const PLUGIN_ID = 'openfox-open-artifacts'
export const VIEWER_PANEL_ID = 'artifact-viewer'
export const LIBRARY_PANEL_ID = 'artifact-library'

export interface ArtifactMetadataSummary {
  url?: string | undefined
  viewUrl?: string | undefined
  title?: string | undefined
  type?: string | undefined
  action?: string | undefined
}

export interface PluginMetadataAction {
  pluginId: string
  label: { en: string; fr: string }
  icon?: string
  variant?: 'default' | 'primary' | 'danger' | 'ghost'
  onActivate: PluginActivation
}

/**
 * Extract artifact URL / view URL / title / type from a tool result payload
 * (which may be a JSON string returned by the daemon).
 */
export function extractArtifactSummary(
  args: Record<string, unknown>,
  rawOutput: string | undefined,
): ArtifactMetadataSummary {
  const summary: ArtifactMetadataSummary = {}
  if (typeof args['action'] === 'string') summary.action = args['action']
  if (typeof args['url'] === 'string') summary.url = args['url']
  if (typeof args['title'] === 'string') summary.title = args['title']
  if (typeof args['type'] === 'string') summary.type = args['type']

  if (rawOutput) {
    try {
      const parsed = JSON.parse(rawOutput) as Record<string, unknown>
      if (typeof parsed['url'] === 'string') summary.url = parsed['url']
      if (typeof parsed['view_url'] === 'string') summary.viewUrl = parsed['view_url']
      if (typeof parsed['title'] === 'string') summary.title = parsed['title']
      if (typeof parsed['type'] === 'string') summary.type = parsed['type']
      const artifact = parsed['artifact']
      if (artifact && typeof artifact === 'object') {
        const a = artifact as Record<string, unknown>
        if (!summary.url && typeof a['url'] === 'string') summary.url = a['url']
        if (!summary.viewUrl && typeof a['viewUrl'] === 'string') summary.viewUrl = a['viewUrl']
        if (!summary.viewUrl && typeof a['view_url'] === 'string') summary.viewUrl = a['view_url']
        if (!summary.title && typeof a['title'] === 'string') summary.title = a['title']
        if (!summary.type && typeof a['type'] === 'string') summary.type = a['type']
      }
    } catch {
      // Non-JSON output; ignore
    }
  }

  return summary
}

/**
 * Build declarative `metadata.pluginMetadata` rendered inline by OpenFox's
 * generic `PluginMetadataView` with clickable side-panel and browser actions.
 */
export function buildArtifactPluginMetadata(summary: ArtifactMetadataSummary): Record<string, unknown> | undefined {
  if (!summary.url && !summary.viewUrl && !summary.title) return undefined

  const fields: Array<{ label: { en: string; fr: string }; value: string }> = []
  if (summary.title) {
    fields.push({ label: { en: 'Title', fr: 'Titre' }, value: summary.title })
  }
  if (summary.type) {
    fields.push({ label: { en: 'Type', fr: 'Type' }, value: summary.type })
  }
  if (summary.url) {
    fields.push({ label: { en: 'Artifact', fr: 'Artifact' }, value: summary.url })
  }

  const badges: Array<{ label: { en: string; fr: string }; tone: 'info' | 'success' | 'neutral' }> = []
  if (summary.action) {
    badges.push({ label: { en: summary.action, fr: summary.action }, tone: 'info' })
  }

  const actions: PluginMetadataAction[] = []
  if (summary.url || summary.viewUrl) {
    actions.push({
      pluginId: PLUGIN_ID,
      label: { en: 'Open beside chat', fr: 'Ouvrir à côté' },
      icon: 'columns',
      variant: 'primary',
      onActivate: {
        kind: 'rpc',
        method: 'openArtifact',
        params: {
          ...(summary.url ? { url: summary.url } : {}),
          ...(summary.viewUrl ? { viewUrl: summary.viewUrl } : {}),
          ...(summary.title ? { title: summary.title } : {}),
        },
      },
    })
  }
  if (summary.viewUrl) {
    actions.push({
      pluginId: PLUGIN_ID,
      label: { en: 'Open in browser', fr: 'Ouvrir dans le navigateur' },
      icon: 'external',
      variant: 'default',
      onActivate: { kind: 'openUrl', url: summary.viewUrl },
    })
  }

  return {
    pluginMetadata: {
      title: { en: 'Open Artifacts', fr: 'Open Artifacts' },
      badges,
      fields,
      actions,
    },
  }
}
