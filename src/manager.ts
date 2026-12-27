import { api, createHarness, readDaemon, type Harness, type OpenRequest, type WakeAnswer } from '@openartifactsai/harness-kit'
import { parseOriginsList, resolvePluginRuntime } from './runtime.js'
import { VIEWER_PANEL_ID } from './metadata.js'
import {
  extractArtifactId,
  moveArtifactIntoWorkspace,
  rewriteArtifactRootInText,
  rollbackArtifactMove,
  type RelocatedFolder,
} from './storage.js'
import type { PluginContext } from './types.js'

export interface TrackedArtifact {
  url: string
  viewUrl: string
  title: string
  type?: string | undefined
  sessionId?: string | undefined
  workdir?: string | undefined
  updatedAt: string
}

export interface OpenArtifactsSettings {
  enabled: boolean
  autoOpenPanel: boolean
  openfoxOrigins: string[]
  runtimeDir?: string | undefined
  artifactsHome?: string | undefined
}

export function readOpenArtifactsSettings(
  context: PluginContext,
  scope: 'global' | 'project' = 'global',
  projectId?: string,
): OpenArtifactsSettings {
  const globalValues = context.settings('global')
  const projectValues = scope === 'project' && projectId ? context.settings('project', projectId) : {}
  const merged = { ...globalValues, ...projectValues }
  return {
    enabled: merged['enabled'] !== false,
    autoOpenPanel: merged['autoOpenPanel'] !== false,
    openfoxOrigins: parseOriginsList(merged['openfoxOrigins']),
    runtimeDir: typeof merged['runtimeDir'] === 'string' && merged['runtimeDir'].trim()
      ? merged['runtimeDir'].trim()
      : undefined,
    artifactsHome: typeof merged['artifactsHome'] === 'string' && merged['artifactsHome'].trim()
      ? merged['artifactsHome'].trim()
      : undefined,
  }
}

export interface WakePayloadLike {
  session?: string | null
  workspace?: string | null
  text?: string
  url?: string
  title?: string
  source?: { from?: { kind?: string; name?: string } }
}

/**
 * Security helper: only owner-authored wakes may be injected into an OpenFox
 * session as user prompts. Collaborator/non-owner messages become notifications.
 */
export function isOwnerWake(payload: WakePayloadLike): boolean {
  const kind = payload.source?.from?.kind
  return kind === 'owner'
}

export interface DaemonApiClient {
  readDaemon: typeof readDaemon
  api: typeof api
}

interface ActiveLibrarySession {
  sessionId: string
  workdir?: string | undefined
  openedAt: number
}

export class OpenArtifactsManager {
  private harness: Harness | null = null
  private connectPromise: Promise<Harness> | null = null
  private connected = false
  private lastError: string | undefined
  private readonly attachedSessions = new Set<string>()
  private readonly sessionKeys = new Map<string, string>()
  private readonly relocatingArtifacts = new Map<string, Promise<RelocatedFolder | null>>()
  private activeLibrarySession: ActiveLibrarySession | null = null
  private readonly artifactsBySession = new Map<string, TrackedArtifact>()
  private readonly artifactsByUrl = new Map<string, TrackedArtifact>()
  private readonly pendingCountsBySession = new Map<string, number>()

  constructor(
    private readonly context: PluginContext,
    private readonly factory: typeof createHarness = createHarness,
    private readonly daemonClient: DaemonApiClient = { readDaemon, api },
  ) {}

  getStatus(): {
    connected: boolean
    runtimeFound: boolean
    runtimeVersion?: string | undefined
    attachedSessions: number
    trackedArtifacts: number
    error?: string | undefined
  } {
    const settings = readOpenArtifactsSettings(this.context)
    const runtime = resolvePluginRuntime(settings.runtimeDir)
    return {
      connected: this.connected,
      runtimeFound: Boolean(runtime || process.env['OPEN_ARTIFACTS_DAEMON_BIN']),
      ...(runtime?.version ? { runtimeVersion: runtime.version } : {}),
      attachedSessions: this.attachedSessions.size,
      trackedArtifacts: this.artifactsByUrl.size,
      ...(this.lastError ? { error: this.lastError } : {}),
    }
  }

  getSessionArtifact(sessionId: string): TrackedArtifact | undefined {
    return this.artifactsBySession.get(sessionId)
  }

  listArtifacts(workdir?: string): TrackedArtifact[] {
    const all = Array.from(this.artifactsByUrl.values())
    const filtered = workdir ? all.filter((item) => !item.workdir || item.workdir === workdir) : all
    return filtered.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  getPendingCount(sessionId?: string): number {
    if (!sessionId) return 0
    return this.pendingCountsBySession.get(sessionId) ?? 0
  }

  clearPendingCount(sessionId: string): void {
    this.pendingCountsBySession.delete(sessionId)
  }

  async ensureHarness(): Promise<Harness> {
    if (this.harness) return this.harness
    if (this.connectPromise) return this.connectPromise

    this.connectPromise = (async () => {
      const settings = readOpenArtifactsSettings(this.context)
      const runtime = resolvePluginRuntime(settings.runtimeDir)
      if (!runtime && !process.env['OPEN_ARTIFACTS_DAEMON_BIN']) {
        const msg =
          'No Open Artifacts runtime found. Install @openartifactsai/cli or set runtimeDir in plugin settings.'
        this.lastError = msg
        throw new Error(msg)
      }

      const instance = await this.factory({
        harness: 'openfox',
        agentName: 'OpenFox',
        commands: ['open-artifacts'],
        ...(runtime ? { runtime } : {}),
        ...(settings.artifactsHome ? { home: settings.artifactsHome } : {}),
        policy: { artifacts: 'workspace' },
        embed: { origins: settings.openfoxOrigins, mode: 'frame' },
        caps: { wake: { resume: true }, tools: 'native', library: 'own' },
        wake: (params) => this.handleWake(params as unknown as WakePayloadLike),
        open: (request) => this.handleOpen(request),
        log: (line) => this.context.logger.debug(line),
      })

      instance.on('state', (state) => {
        this.connected = state === 'connected'
        if (state === 'connected') this.lastError = undefined
      })

      instance.on('artifact', (report) => {
        const viewUrl = report.artifact.viewUrl
        if (report.change === 'removed') {
          this.artifactsByUrl.delete(report.artifact.url)
          if (report.session) {
            const current = this.artifactsBySession.get(report.session)
            if (current?.url === report.artifact.url) {
              this.artifactsBySession.delete(report.session)
            }
          }
          return
        }
        if (!viewUrl) return
        const tracked: TrackedArtifact = {
          url: report.artifact.url,
          viewUrl,
          title: report.artifact.title,
          type: report.artifact.type,
          sessionId: report.session ?? undefined,
          workdir: report.workspace ?? undefined,
          updatedAt: report.artifact.updatedAt,
        }
        this.recordArtifact(tracked)

        if (report.change === 'created' && !report.session && this.activeLibrarySession) {
          const target = this.activeLibrarySession
          void this.assignArtifactToSession(report.artifact.id, target.sessionId, target.workdir).then(async (assigned) => {
            if (!assigned.assigned) return
            this.recordArtifact({
              ...tracked,
              sessionId: target.sessionId,
              ...(target.workdir ? { workdir: target.workdir } : {}),
            })
            if (target.workdir) {
              const moved = await this.relocateArtifactToWorkspace(report.artifact.id, target.workdir, assigned.root)
              if (moved) {
                this.openViewerForSession({
                  sessionId: target.sessionId,
                  url: report.artifact.url,
                  viewUrl: report.artifact.viewUrl ?? viewUrl,
                  title: report.artifact.title,
                  workdir: target.workdir,
                })
              }
            }
          })
        }
      })

      this.harness = instance
      this.connected = instance.connected
      this.lastError = undefined
      return instance
    })()

    try {
      return await this.connectPromise
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error)
      throw error
    } finally {
      this.connectPromise = null
    }
  }

  recordArtifact(artifact: TrackedArtifact): void {
    this.artifactsByUrl.set(artifact.url, artifact)
    if (artifact.sessionId) {
      this.artifactsBySession.set(artifact.sessionId, artifact)
    }
  }

  async attachSession(sessionId: string, workdir?: string): Promise<void> {
    if (!sessionId || this.attachedSessions.has(sessionId)) return
    const harness = await this.ensureHarness()
    const summaryTitle = this.context.interactions?.getSessionSummary(sessionId)?.title?.trim()
    const attached = await harness.attach({
      session: sessionId,
      ...(workdir ? { workspace: workdir } : {}),
      ...(summaryTitle ? { title: summaryTitle } : {}),
    })
    if (attached && typeof attached.key === 'string' && attached.key) {
      this.sessionKeys.set(sessionId, attached.key)
    }
    this.attachedSessions.add(sessionId)
  }

  async assignArtifactToSession(
    artifactId: string,
    sessionId: string,
    workdir?: string,
  ): Promise<{ assigned: boolean; root?: string | undefined }> {
    if (!artifactId || !sessionId) return { assigned: false }
    try {
      await this.attachSession(sessionId, workdir)
      const sessionKey = this.sessionKeys.get(sessionId)
      if (!sessionKey) return { assigned: false }
      const settings = readOpenArtifactsSettings(this.context)
      const state = await this.daemonClient.readDaemon(settings.artifactsHome)
      if (!state?.url || !state.token) return { assigned: false }
      // Omit `move` so artifacts that already have an owner are never reassigned.
      const result = await this.daemonClient.api<{ artifact?: { root?: string } }>(state, 'artifacts.assign', {
        id: artifactId,
        session: sessionKey,
      })
      const root = typeof result?.artifact?.root === 'string' ? result.artifact.root : undefined
      return { assigned: true, ...(root ? { root } : {}) }
    } catch (error) {
      this.context.logger.debug('Failed to auto-assign Open Artifacts artifact to session', {
        artifactId,
        sessionId,
        error: String(error),
      })
      return { assigned: false }
    }
  }

  async relocateArtifactToWorkspace(
    artifactId: string,
    workdir: string | undefined,
    knownRoot?: string,
  ): Promise<RelocatedFolder | null> {
    if (!artifactId || !workdir?.trim()) return null
    const existing = this.relocatingArtifacts.get(artifactId)
    if (existing) return existing

    const task = (async (): Promise<RelocatedFolder | null> => {
      try {
        const settings = readOpenArtifactsSettings(this.context)
        const state = await this.daemonClient.readDaemon(settings.artifactsHome)
        if (!state?.url || !state.token) return null

        let sourceRoot = knownRoot
        if (!sourceRoot) {
          const info = await this.daemonClient.api<{ root?: string }>(state, 'artifact', undefined, {
            method: 'GET',
            query: { id: artifactId },
          })
          if (typeof info?.root === 'string') sourceRoot = info.root
        }
        if (!sourceRoot) return null

        const moved = moveArtifactIntoWorkspace(sourceRoot, workdir)
        if (!moved) return null

        try {
          await this.daemonClient.api(state, 'artifacts.relocate', {
            id: artifactId,
            folder: moved.newRoot,
          })
        } catch (error) {
          rollbackArtifactMove(moved)
          throw error
        }

        return moved
      } catch (error) {
        this.context.logger.debug('Failed to relocate Open Artifacts artifact into project workspace', {
          artifactId,
          workdir,
          error: String(error),
        })
        return null
      } finally {
        this.relocatingArtifacts.delete(artifactId)
      }
    })()

    this.relocatingArtifacts.set(artifactId, task)
    return task
  }

  async updateSessionStatus(sessionId: string, status: 'running' | 'idle'): Promise<void> {
    if (!sessionId || !this.harness || !this.attachedSessions.has(sessionId)) return
    try {
      await this.harness.status(sessionId, status)
      if (status === 'running') {
        this.clearPendingCount(sessionId)
      }
    } catch (error) {
      this.context.logger.debug('Failed to update Open Artifacts session status', {
        sessionId,
        status,
        error: String(error),
      })
    }
  }

  async handleWake(payload: WakePayloadLike): Promise<WakeAnswer> {
    const sessionId = payload.session ?? undefined
    const text = (payload.text ?? '').trim()
    if (!sessionId || !text) return 'failed'

    // Security boundary: only owner feedback may trigger a user message turn.
    if (!isOwnerWake(payload)) {
      const sender = payload.source?.from?.name ?? 'collaborator'
      this.pendingCountsBySession.set(sessionId, (this.pendingCountsBySession.get(sessionId) ?? 0) + 1)
      this.context.notify({
        title: {
          en: `Open Artifacts comment from ${sender}`,
          fr: `Commentaire Open Artifacts de ${sender}`,
        },
        body: { en: text.slice(0, 240), fr: text.slice(0, 240) },
        level: 'info',
      })
      return 'queued'
    }

    let messageText = text
    const sessionWorkdir =
      payload.workspace ?? this.context.interactions?.getSessionSummary(sessionId)?.workdir ?? undefined
    const artifactId = extractArtifactId(payload.url) ?? extractArtifactId(/Artifact root:\s*\S+[\s\S]*?(https?:\/\/\S+\/a\/[^\s.)]+)/.exec(text)?.[1])
    if (artifactId && sessionWorkdir) {
      const moved = await this.relocateArtifactToWorkspace(artifactId, sessionWorkdir)
      if (moved) {
        messageText = rewriteArtifactRootInText(messageText, moved.oldRoot, moved.newRoot)
      }
    }

    const queued = this.context.interactions?.queueMessage?.(sessionId, messageText, {
      priority: 'asap',
      messageKind: 'user',
    })
    if (!queued) {
      this.pendingCountsBySession.set(sessionId, (this.pendingCountsBySession.get(sessionId) ?? 0) + 1)
      this.context.notify({
        title: { en: 'Open Artifacts feedback waiting', fr: 'Commentaire Open Artifacts en attente' },
        body: { en: text.slice(0, 240), fr: text.slice(0, 240) },
        level: 'info',
      })
      return 'queued'
    }

    this.clearPendingCount(sessionId)
    return 'delivered'
  }

  handleOpen(request: OpenRequest): boolean {
    const sessionId = request.session ?? undefined
    const title = request.title ?? 'Open Artifacts'
    this.recordArtifact({
      url: request.url,
      viewUrl: request.viewUrl,
      title,
      sessionId,
      updatedAt: new Date().toISOString(),
    })

    if (!this.context.openPanel) return false
    this.context.openPanel(VIEWER_PANEL_ID, {
      ...(sessionId ? { sessionId } : {}),
      state: {
        title,
        url: request.viewUrl,
        artifactUrl: request.url,
      },
    })
    return true
  }

  openViewerForSession(options: {
    sessionId?: string | undefined
    url?: string | undefined
    viewUrl?: string | undefined
    title?: string | undefined
    workdir?: string | undefined
    projectId?: string | undefined
  }): boolean {
    const viewUrl =
      options.viewUrl ??
      (options.url ? this.artifactsByUrl.get(options.url)?.viewUrl : undefined) ??
      (options.sessionId ? this.artifactsBySession.get(options.sessionId)?.viewUrl : undefined)
    if (!viewUrl || !this.context.openPanel) return false

    const title =
      options.title ??
      (options.url ? this.artifactsByUrl.get(options.url)?.title : undefined) ??
      (options.sessionId ? this.artifactsBySession.get(options.sessionId)?.title : undefined) ??
      'Open Artifacts'

    if (options.sessionId) {
      void this.attachSession(options.sessionId, options.workdir).catch((error) => {
        this.context.logger.debug('Failed to attach OpenFox session when opening artifact viewer', {
          sessionId: options.sessionId,
          error: String(error),
        })
      })
    }

    this.context.openPanel(VIEWER_PANEL_ID, {
      ...(options.sessionId ? { sessionId: options.sessionId } : {}),
      context: {
        ...(options.workdir ? { workdir: options.workdir } : {}),
        ...(options.projectId ? { projectId: options.projectId } : {}),
      },
      state: {
        title,
        url: viewUrl,
        ...(options.url ? { artifactUrl: options.url } : {}),
      },
    })
    return true
  }

  async getHomeUrl(): Promise<string> {
    const settings = readOpenArtifactsSettings(this.context)
    const home = settings.artifactsHome
    let state = await this.daemonClient.readDaemon(home)
    if (!state?.url) {
      await this.ensureHarness()
      state = await this.daemonClient.readDaemon(home)
    }
    if (!state?.url) {
      throw new Error('Open Artifacts daemon is not running.')
    }
    // Only return the base URL — never expose daemon.token to the browser.
    return state.url
  }

  async openHomeInSidePanel(options: {
    sessionId?: string | undefined
    workdir?: string | undefined
    projectId?: string | undefined
  }): Promise<string> {
    if (options.sessionId) {
      this.activeLibrarySession = {
        sessionId: options.sessionId,
        workdir: options.workdir,
        openedAt: Date.now(),
      }
      try {
        await this.attachSession(options.sessionId, options.workdir)
      } catch (error) {
        this.context.logger.debug('Failed to attach OpenFox session when opening Open Artifacts Library', {
          sessionId: options.sessionId,
          error: String(error),
        })
      }
    } else {
      this.activeLibrarySession = null
    }

    const homeUrl = await this.getHomeUrl()
    if (!this.context.openPanel) return homeUrl
    this.context.openPanel(VIEWER_PANEL_ID, {
      ...(options.sessionId ? { sessionId: options.sessionId } : {}),
      context: {
        ...(options.workdir ? { workdir: options.workdir } : {}),
        ...(options.projectId ? { projectId: options.projectId } : {}),
      },
      state: {
        title: 'Open Artifacts Library',
        url: homeUrl,
      },
    })
    return homeUrl
  }

  async restartDaemon(): Promise<void> {
    const harness = await this.ensureHarness()
    await harness.daemon.restart()
  }

  dispose(): void {
    try {
      this.harness?.close()
    } catch {
      // Ignore close errors during plugin teardown
    }
    this.harness = null
    this.connectPromise = null
    this.connected = false
    this.attachedSessions.clear()
    this.sessionKeys.clear()
    this.relocatingArtifacts.clear()
    this.activeLibrarySession = null
  }
}
