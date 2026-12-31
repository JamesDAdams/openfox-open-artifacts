import { OpenArtifactsManager, readOpenArtifactsSettings } from './manager.js'
import {
  LIBRARY_PANEL_ID,
  PLUGIN_ID,
  VIEWER_PANEL_ID,
  buildArtifactPluginMetadata,
  extractArtifactSummary,
} from './metadata.js'
import type { DeclarativeNode, PluginRegistry, PluginToolContext } from './types.js'

let activeManager: OpenArtifactsManager | null = null

const OPEN_ARTIFACTS_ICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#2f5bb7" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M8.51 17.57L8.46 17.58A2.75 2.75 0 0 1 5.27 15.35L3.89 7.47A2.75 2.75 0 0 1 6.12 4.29L11.04 3.42A2.75 2.75 0 0 1 14.23 5.65L14.41 6.71"/><path d="M12.71 6.47L17.67 7.16A2.75 2.75 0 0 1 20.01 10.27L18.89 18.19A2.75 2.75 0 0 1 15.79 20.53L10.83 19.84A2.75 2.75 0 0 1 8.49 16.73L9.61 8.81A2.75 2.75 0 0 1 12.71 6.47Z"/><circle cx="14.25" cy="13.5" r="1.5" fill="#2f5bb7" stroke="none"/></svg>'

const DEFAULT_TOOL_SPECS = [
  {
    name: 'Artifact',
    description:
      'Create, list, publish, read, history, open, call, adopt, import, delete, share, or sync Open Artifacts (slides, UI designs, whiteboards, sheets, dashboards, docs, motion, design systems, pages).',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', description: 'Action to run (quickstart, list, publish, read, open, call, ...)' },
        type: { type: 'string' },
        intent: { type: 'string' },
        url: { type: 'string' },
        title: { type: 'string' },
        path: { type: 'string' },
        paths: { type: 'array', items: { type: 'string' } },
        content: { type: 'string' },
        name: { type: 'string' },
        args: { type: 'object' },
      },
      required: ['action'],
    },
  },
  {
    name: 'ArtifactData',
    description: 'Read or mutate structured store documents inside store-backed Open Artifacts (whiteboards, data dashboards, motion).',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', description: 'get, list, query, set, update, delete, str_replace, batch' },
        url: { type: 'string' },
        collection: { type: 'string' },
        id: { type: 'string' },
        data: { type: 'object' },
      },
      required: ['action', 'url'],
    },
  },
  {
    name: 'ArtifactComments',
    description: 'Read, reply to, resolve, reopen, or wait on comment threads left by the user inside an Open Artifacts viewer.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', description: 'read, reply, resolve, reopen, wait' },
        url: { type: 'string' },
        thread_id: { type: 'string' },
        text: { type: 'string' },
        asked_in: { type: 'string' },
      },
      required: ['action', 'url'],
    },
  },
] as const

function buildLibraryNodes(manager: OpenArtifactsManager, workdir?: string): DeclarativeNode[] {
  const status = manager.getStatus()
  const artifacts = manager.listArtifacts(workdir)

  const nodes: DeclarativeNode[] = [
    {
      type: 'card',
      title: { en: 'Daemon Status', fr: 'Statut du daemon' },
      children: [
        {
          type: 'stack',
          direction: 'row',
          gap: 'sm',
          align: 'center',
          justify: 'between',
          children: [
            {
              type: 'badge',
              label: status.connected
                ? { en: 'Connected', fr: 'Connecté' }
                : status.runtimeFound
                  ? { en: 'Standby', fr: 'En veille' }
                  : { en: 'Runtime missing', fr: 'Runtime manquant' },
              tone: status.connected ? 'success' : status.runtimeFound ? 'info' : 'warning',
            },
            {
              type: 'stack',
              direction: 'row',
              gap: 'xs',
              children: [
                {
                  type: 'button',
                  label: { en: 'Open Home', fr: 'Ouvrir l’accueil' },
                  icon: 'external',
                  variant: 'primary',
                  onActivate: { kind: 'rpc', method: 'openHome' },
                },
                {
                  type: 'button',
                  label: { en: 'Restart daemon', fr: 'Redémarrer' },
                  icon: 'refresh',
                  variant: 'default',
                  onActivate: { kind: 'rpc', method: 'restartDaemon' },
                },
              ],
            },
          ],
        },
        ...(status.error
          ? [
              {
                type: 'callout' as const,
                tone: 'warning' as const,
                title: { en: 'Connection error', fr: 'Erreur de connexion' },
                text: { en: status.error, fr: status.error },
              },
            ]
          : []),
      ],
    },
  ]

  if (artifacts.length === 0) {
    nodes.push({
      type: 'callout',
      tone: 'info',
      title: { en: 'No artifacts yet', fr: 'Aucun artifact pour le moment' },
      text: {
        en: 'Ask the agent to create one with /open-artifacts slides ..., design ..., whiteboard ..., sheets ..., data ..., docs ..., or motion ...',
        fr: 'Demande à l’agent d’en créer un avec /open-artifacts slides ..., design ..., whiteboard ..., sheets ..., data ..., docs ..., ou motion ...',
      },
    })
    return nodes
  }

  for (const item of artifacts) {
    nodes.push({
      type: 'card',
      title: { en: item.title, fr: item.title },
      subtitle: { en: item.type ?? item.url, fr: item.type ?? item.url },
      children: [
        {
          type: 'stack',
          direction: 'row',
          gap: 'xs',
          children: [
            {
              type: 'button',
              label: { en: 'Open beside chat', fr: 'Ouvrir à côté' },
              icon: 'columns',
              variant: 'primary',
              onActivate: {
                kind: 'rpc',
                method: 'openArtifact',
                params: { url: item.url, viewUrl: item.viewUrl, title: item.title },
              },
            },
            {
              type: 'button',
              label: { en: 'Browser', fr: 'Navigateur' },
              icon: 'external',
              variant: 'default',
              onActivate: { kind: 'openUrl', url: item.viewUrl },
            },
          ],
        },
      ],
    })
  }

  return nodes
}

function formatToolCallOutput(result: unknown): { output: string; isError: boolean } {
  if (result && typeof result === 'object') {
    const obj = result as { content?: Array<{ type?: string; text?: string }>; isError?: boolean }
    if (Array.isArray(obj.content)) {
      const text = obj.content
        .map((part) => (typeof part.text === 'string' ? part.text : ''))
        .filter(Boolean)
        .join('\n')
      return { output: text || JSON.stringify(result), isError: Boolean(obj.isError) }
    }
    return { output: JSON.stringify(result, null, 2), isError: Boolean(obj.isError) }
  }
  return { output: String(result ?? ''), isError: false }
}

export function register(registry: PluginRegistry): void {
  // Capture the plugin context during register() — `registry.context` throws
  // once registration completes.
  const context = registry.context
  const manager = new OpenArtifactsManager(context)
  activeManager = manager

  registry.registerSettings({
    fields: [
      {
        key: 'enabled',
        type: 'boolean',
        scope: 'project',
        default: true,
        label: { en: 'Enable Open Artifacts tools', fr: 'Activer les outils Open Artifacts' },
        description: {
          en: 'Expose Artifact, ArtifactData, and ArtifactComments tools to agents in this project.',
          fr: 'Expose les outils Artifact, ArtifactData et ArtifactComments aux agents dans ce projet.',
        },
      },
      {
        key: 'autoOpenPanel',
        type: 'boolean',
        scope: 'global',
        default: true,
        label: { en: 'Auto-open side viewer', fr: 'Ouvrir automatiquement le panneau latéral' },
        description: {
          en: 'Open the live artifact viewer beside the conversation whenever an artifact is published or opened.',
          fr: 'Ouvre la visionneuse live à côté de la conversation dès qu’un artifact est publié ou ouvert.',
        },
      },
      {
        key: 'openfoxOrigins',
        type: 'text',
        scope: 'global',
        default:
          'http://localhost:10369,http://127.0.0.1:10369,http://localhost:10370,http://127.0.0.1:10370,http://localhost:10371,http://127.0.0.1:10371,http://localhost:10469,http://127.0.0.1:10469,http://localhost:10470,http://127.0.0.1:10470,http://localhost:10471,http://127.0.0.1:10471',
        label: { en: 'Allowed OpenFox origins', fr: 'Origines OpenFox autorisées' },
        description: {
          en: 'Comma-separated origins declared to Open Artifacts for direct local iframe postMessage integration.',
          fr: 'Liste d’origines séparées par des virgules déclarées à Open Artifacts pour le postMessage local direct.',
        },
      },
      {
        key: 'runtimeDir',
        type: 'path',
        scope: 'global',
        label: { en: 'Runtime directory override', fr: 'Dossier runtime personnalisé' },
        description: {
          en: 'Optional path to a custom @openartifactsai/cli runtime directory. Leave empty to use the plugin dependency.',
          fr: 'Chemin optionnel vers un runtime @openartifactsai/cli personnalisé. Laisser vide pour utiliser celui du plugin.',
        },
      },
      {
        key: 'artifactsHome',
        type: 'path',
        scope: 'global',
        label: { en: 'Open Artifacts home override', fr: 'Dossier Open Artifacts personnalisé' },
        description: {
          en: 'Optional OPEN_ARTIFACTS_HOME override.',
          fr: 'Surcharge optionnelle de OPEN_ARTIFACTS_HOME.',
        },
      },
    ],
  })

  // Side-by-side live artifact viewer (direct loopback locally, auto-proxied over LAN)
  registry.registerUiPanel({
    id: VIEWER_PANEL_ID,
    title: { en: 'Open Artifacts', fr: 'Open Artifacts' },
    placement: 'side',
    width: { initial: 960, initialRatio: 0.72, min: 380, max: 2000 },
    kind: 'iframe',
    allowDirectLoopback: true,
    sandbox: ['allow-scripts', 'allow-forms', 'allow-same-origin', 'allow-downloads', 'allow-popups'],
    // Remote browsers read the Shell through the OpenFox proxy: the daemon's own
    // `/api/open-artifacts.*` calls and the editor URL boot returns
    // (`<label>.type.localhost`, `<id>.frame.localhost`, same port) must go back
    // to the daemon instead of OpenFox or the reader's machine. Nothing else is
    // relayed, and no daemon credential is ever sent.
    proxy: {
      apiPrefixes: ['/api/open-artifacts.'],
      hostPatterns: ['*.type.localhost', '*.frame.localhost'],
      sameOriginWrites: true,
    },
  })

  // Side-by-side library panel
  registry.registerUiPanel({
    id: LIBRARY_PANEL_ID,
    title: { en: 'Open Artifacts Library', fr: 'Bibliothèque Open Artifacts' },
    placement: 'side',
    width: { initial: 460, min: 340, max: 900 },
    kind: 'declarative',
    content: buildLibraryNodes(manager),
  })

  registry.registerUiComponent({
    id: 'open-artifacts-header-btn',
    zone: 'session.header.actions',
    component: {
      type: 'button',
      id: 'open-artifacts-header-btn',
      label: { en: 'Open Artifacts', fr: 'Open Artifacts' },
      title: { en: 'Open Artifacts Library', fr: 'Ouvrir la bibliothèque Open Artifacts' },
      icon: OPEN_ARTIFACTS_ICON_SVG,
      variant: 'ghost',
      onActivate: { kind: 'rpc', method: 'openHome' },
    },
  })

  registry.registerUiAction({
    id: 'open-artifacts-toggle',
    slot: 'session.header.actions',
    label: { en: 'Artifacts', fr: 'Artifacts' },
    icon: 'columns',
    tooltip: { en: 'Open artifact viewer or library', fr: 'Ouvrir la visionneuse ou la bibliothèque d’artifacts' },
    visibleWhen: { hasSession: true },
    onActivate: { kind: 'rpc', method: 'openCurrentOrLibrary' },
  })

  registry.registerUiAction({
    id: 'open-artifacts-menu',
    slot: 'plugin.menu',
    label: { en: 'Open Artifacts', fr: 'Open Artifacts' },
    icon: 'columns',
    onActivate: { kind: 'rpc', method: 'openLibrary' },
  })

  registry.registerUiBadge({
    id: 'open-artifacts-pending',
    slot: 'session.header.badges',
    label: { en: 'Artifacts', fr: 'Artifacts' },
    icon: 'columns',
    visibleWhen: { hasSession: true },
    source: { kind: 'rpc', method: 'badgeStatus', refreshMs: 4000, cacheScope: 'session' },
  })

  // Register the 3 canonical Open Artifacts tools
  for (const spec of DEFAULT_TOOL_SPECS) {
    registry.registerTool({
      name: spec.name,
      description: spec.description,
      parameters: spec.parameters,
      defaultAgents: ['builder'],
      available: (ctx) => readOpenArtifactsSettings(context, ctx?.projectId ? 'project' : 'global', ctx?.projectId).enabled,
      execute: async (args, ctx: PluginToolContext) => {
        try {
          const harness = await manager.ensureHarness()
          if (ctx.sessionId) {
            await manager.attachSession(ctx.sessionId, ctx.workdir)
            await manager.updateSessionStatus(ctx.sessionId, 'running')
          }

          const rawResult = await harness.call(spec.name, args, {
            ...(ctx.sessionId ? { session: ctx.sessionId } : {}),
            ...(ctx.workdir ? { workspace: ctx.workdir } : {}),
          })
          const { output, isError } = formatToolCallOutput(rawResult)
          const summary = extractArtifactSummary(args, output)

          if (summary.url && !summary.viewUrl) {
            try {
              const resolvedViewUrl = await harness.viewUrl(summary.url)
              if (resolvedViewUrl) summary.viewUrl = resolvedViewUrl
            } catch {
              // Non-fatal
            }
          }

          if (summary.url && summary.viewUrl) {
            manager.recordArtifact({
              url: summary.url,
              viewUrl: summary.viewUrl,
              title: summary.title ?? summary.url,
              type: summary.type,
              sessionId: ctx.sessionId || undefined,
              workdir: ctx.workdir || undefined,
              updatedAt: new Date().toISOString(),
            })

            const settings = readOpenArtifactsSettings(
              context,
              ctx.projectId ? 'project' : 'global',
              ctx.projectId,
            )
            if (
              settings.autoOpenPanel &&
              (spec.name === 'Artifact' && (summary.action === 'publish' || summary.action === 'open'))
            ) {
              manager.openViewerForSession({
                sessionId: ctx.sessionId,
                url: summary.url,
                viewUrl: summary.viewUrl,
                title: summary.title,
                workdir: ctx.workdir,
                projectId: ctx.projectId,
              })
            }
          }

          const metadata = buildArtifactPluginMetadata(summary)
          return {
            success: !isError,
            output,
            ...(isError ? { error: output } : {}),
            ...(metadata ? { metadata } : {}),
          }
        } catch (error) {
          return {
            success: false,
            error: error instanceof Error ? error.message : String(error),
          }
        }
      },
    })
  }

  registry.registerCommand({
    id: 'open-artifacts',
    name: 'Open Artifacts',
    parameters: [
      {
        name: 'type',
        label: { en: 'Type', fr: 'Type' },
        description: { en: 'Artifact type to create or open', fr: 'Type d’artifact à créer ou ouvrir' },
        options: [
          {
            value: 'slides',
            label: { en: 'Slides', fr: 'Présentation' },
            description: { en: 'Slide deck presentation', fr: 'Présentation par diapositives' },
          },
          {
            value: 'canvas',
            label: { en: 'Design canvas', fr: 'Canvas UI' },
            description: { en: 'UI & visual design canvas', fr: 'Canvas de design visuel et UI' },
          },
          {
            value: 'whiteboard',
            label: { en: 'Whiteboard', fr: 'Tableau blanc' },
            description: { en: 'Diagrams & visual notes', fr: 'Schémas et notes visuelles' },
          },
          {
            value: 'sheet',
            label: { en: 'Spreadsheet', fr: 'Tableur' },
            description: { en: 'Grid & formulas', fr: 'Feuille de calcul et formules' },
          },
          {
            value: 'dashboard',
            label: { en: 'Dashboard', fr: 'Tableau de bord' },
            description: { en: 'Interactive data dashboard', fr: 'Tableau de bord de données interactif' },
          },
          {
            value: 'doc',
            label: { en: 'Document', fr: 'Document' },
            description: { en: 'Rich structured document', fr: 'Document structuré' },
          },
          {
            value: 'motion',
            label: { en: 'Motion', fr: 'Animation' },
            description: { en: 'Animated film / motion graphic', fr: 'Animation / vidéo courte' },
          },
          {
            value: 'design-system',
            label: { en: 'Design system', fr: 'Design system' },
            description: { en: 'Tokens & component library', fr: 'Tokens et bibliothèque de composants' },
          },
          {
            value: 'page',
            label: { en: 'Interactive page', fr: 'Page interactive' },
            description: { en: 'Standalone web page / prototype', fr: 'Page web interactive / prototype' },
          },
        ],
      },
      {
        name: 'input',
        label: { en: 'Request', fr: 'Demande' },
        description: { en: 'What to create or update', fr: 'Ce qu’il faut créer ou modifier' },
      },
    ],
    prompt:
      'Use the Open Artifacts tools (`Artifact`, `ArtifactData`, `ArtifactComments`) to create or update a `{{type}}` artifact for this request: {{input}}. Start with `Artifact { action: "quickstart", intent: "..." }`, publish the files, and call `Artifact { action: "open", url }` so it appears in the side viewer.',
  })

  registry.registerSkillSource({
    id: PLUGIN_ID,
    label: { en: 'Open Artifacts', fr: 'Open Artifacts' },
    load: () => [
      {
        id: 'open-artifacts',
        name: 'Open Artifacts',
        description:
          'Create and iterate on rich local artifacts (slides, UI designs, whiteboards, sheets, data dashboards, docs, motion, design systems, pages) with live preview and user comments.',
        prompt:
          'When asked to create or update a slide deck, design canvas, whiteboard, spreadsheet, dashboard, doc, motion film, design system, or interactive page, use the `Artifact`, `ArtifactData`, and `ArtifactComments` tools. Always start with `Artifact { action: "quickstart", intent }`, publish changes, and open the artifact so the user can edit or leave comments right beside the chat. When the user sends a comment back into the chat, inspect the thread with `ArtifactComments { action: "read", url }`, apply the requested edits, and reply.',
      },
    ],
  })

  // Keep session state synced with the Open Artifacts daemon
  registry.registerHook('session.created', async (payload) => {
    const workdir = typeof payload.data['workdir'] === 'string' ? payload.data['workdir'] : undefined
    if (!payload.sessionId) return
    try {
      const settings = readOpenArtifactsSettings(
        context,
        payload.projectId ? 'project' : 'global',
        payload.projectId,
      )
      if (!settings.enabled) return
      await manager.attachSession(payload.sessionId, workdir)
    } catch {
      // Lazy connect will retry when a tool is invoked
    }
  })

  registry.registerHook('turn.completed', async (payload) => {
    if (!payload.sessionId) return
    await manager.updateSessionStatus(payload.sessionId, 'idle')
  })

  // RPC endpoints for UI actions and panels
  registry.registerRpc('initPanel', async (params, ctx) => {
    if (params['panelId'] === LIBRARY_PANEL_ID) {
      return { content: buildLibraryNodes(manager, ctx.workdir) }
    }
    return {}
  })

  registry.registerRpc('openLibrary', async (_params, ctx) => ({
    openPanel: LIBRARY_PANEL_ID,
    content: buildLibraryNodes(manager, ctx.workdir),
  }))

  registry.registerRpc('openCurrentOrLibrary', async (_params, ctx) => {
    const current = ctx.sessionId ? manager.getSessionArtifact(ctx.sessionId) : undefined
    if (current) {
      manager.openViewerForSession({
        sessionId: ctx.sessionId,
        url: current.url,
        viewUrl: current.viewUrl,
        title: current.title,
        workdir: ctx.workdir,
        projectId: ctx.projectId,
      })
      return { ok: true, opened: current.url }
    }
    return { openPanel: LIBRARY_PANEL_ID, content: buildLibraryNodes(manager, ctx.workdir) }
  })

  registry.registerRpc('openArtifact', async (params, ctx) => {
    const url = typeof params['url'] === 'string' ? params['url'] : undefined
    const viewUrl = typeof params['viewUrl'] === 'string' ? params['viewUrl'] : undefined
    const title = typeof params['title'] === 'string' ? params['title'] : undefined
    const opened = manager.openViewerForSession({
      sessionId: ctx.sessionId,
      url,
      viewUrl,
      title,
      workdir: ctx.workdir,
      projectId: ctx.projectId,
    })
    return { ok: opened }
  })

  registry.registerRpc('listArtifacts', async (_params, ctx) => ({
    artifacts: manager.listArtifacts(ctx.workdir),
    status: manager.getStatus(),
  }))

  registry.registerRpc('openHome', async (_params, ctx) => {
    const opened = await manager.openHomeInSidePanel({
      sessionId: ctx.sessionId,
      workdir: ctx.workdir,
      projectId: ctx.projectId,
    })
    // Do NOT return `url` here — OpenFox auto-opens `result.url` in a new tab.
    return { ok: true, opened }
  })

  registry.registerRpc('restartDaemon', async (_params, ctx) => {
    await manager.restartDaemon()
    context.notify({
      title: { en: 'Open Artifacts daemon restarted', fr: 'Daemon Open Artifacts redémarré' },
      level: 'success',
    })
    return { ok: true, content: buildLibraryNodes(manager, ctx.workdir) }
  })

  registry.registerRpc('status', async () => manager.getStatus())

  registry.registerRpc('badgeStatus', async (_params, ctx) => {
    const pending = manager.getPendingCount(ctx.sessionId)
    if (pending > 0) {
      return {
        visible: true,
        value: pending,
        tone: 'warning',
        tooltip: {
          en: `${pending} Open Artifacts comment(s) waiting`,
          fr: `${pending} commentaire(s) Open Artifacts en attente`,
        },
      }
    }
    const artifact = ctx.sessionId ? manager.getSessionArtifact(ctx.sessionId) : undefined
    if (artifact) {
      return {
        visible: true,
        value: artifact.type ?? 'artifact',
        tone: 'info',
        tooltip: { en: artifact.title, fr: artifact.title },
      }
    }
    return { visible: false }
  })
}

export function deactivate(): void {
  activeManager?.dispose()
  activeManager = null
}
