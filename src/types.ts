export type LocalizedString = { en: string; fr: string }
export type PluginBadgeTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'
export type PluginSettingValue = string | number | boolean

export type PluginActivation =
  | { kind: 'rpc'; method: string; params?: Record<string, unknown> }
  | { kind: 'openPanel'; panelId: string }
  | { kind: 'closePanel' }
  | { kind: 'openUrl'; url: string }
  | { kind: 'openSettings'; tab?: string }

export interface PluginVisibilityCondition {
  hasSession?: boolean
  hasProject?: boolean
  hasMessage?: boolean
  eq?: Record<string, unknown>
  neq?: Record<string, unknown>
}

export interface PluginUiAction {
  id: string
  slot: string
  label: LocalizedString
  icon?: string
  variant?: 'default' | 'primary' | 'danger' | 'ghost'
  tooltip?: LocalizedString
  visibleWhen?: PluginVisibilityCondition
  onActivate: PluginActivation
}

export interface PluginUiComponent {
  id: string
  zone: string
  position?: 'before' | 'after' | 'inside'
  order?: number
  visibleWhen?: PluginVisibilityCondition
  component: DeclarativeNode
}

export interface PluginUiBadge {
  id: string
  slot: string
  label: LocalizedString
  tone?: PluginBadgeTone
  tooltip?: LocalizedString
  icon?: string
  appearance?: 'badge' | 'icon'
  value?: string
  visibleWhen?: PluginVisibilityCondition
  source?: {
    kind: 'rpc'
    method: string
    refreshMs?: number
    cacheScope?: 'context' | 'session' | 'workdir' | 'project'
  }
}

export type PluginIframeSandboxToken =
  | 'allow-scripts'
  | 'allow-forms'
  | 'allow-same-origin'
  | 'allow-downloads'
  | 'allow-popups'
  | 'allow-popups-to-escape-sandbox'
  | 'allow-modals'

export type DeclarativeNode =
  | { type: 'text'; text: LocalizedString; muted?: boolean; className?: string; title?: LocalizedString }
  | { type: 'badge'; label: LocalizedString; tone?: PluginBadgeTone; className?: string }
  | {
      type: 'button'
      id?: string
      label: LocalizedString
      title?: LocalizedString
      variant?: 'default' | 'primary' | 'danger' | 'success' | 'ghost' | 'pill' | 'link'
      icon?: string
      disabled?: boolean
      className?: string
      onActivate?: PluginActivation
    }
  | { type: 'divider' }
  | {
      type: 'stack'
      direction?: 'row' | 'column'
      gap?: 'none' | 'xs' | 'sm' | 'md' | 'lg'
      align?: 'start' | 'center' | 'end' | 'stretch'
      justify?: 'start' | 'center' | 'end' | 'between'
      className?: string
      children: DeclarativeNode[]
    }
  | {
      type: 'card'
      title?: LocalizedString
      subtitle?: LocalizedString
      tone?: PluginBadgeTone
      className?: string
      children: DeclarativeNode[]
    }
  | { type: 'callout'; tone?: PluginBadgeTone; title?: LocalizedString; text: LocalizedString; icon?: string }

export interface PluginUiPanelProxyPolicy {
  /** `/api/` namespaces served by the Open Artifacts daemon, relayed through the OpenFox proxy. */
  apiPrefixes?: string[]
  /** Loopback names of the daemon's type servers and artifact frames, same scheme and port. */
  hostPatterns?: string[]
  /** The daemon only accepts writes from its own origin: present the proxied request as such. */
  sameOriginWrites?: boolean
}

export interface PluginUiPanel {
  id: string
  title: LocalizedString
  size?: 'sm' | 'md' | 'lg' | 'xl' | '2xl' | '3xl' | 'full'
  placement?: 'modal' | 'side'
  width?: { initial?: number; initialRatio?: number; min?: number; max?: number }
  kind: 'declarative' | 'iframe'
  content?: DeclarativeNode[]
  footer?: DeclarativeNode[]
  url?: string
  allowDirectLoopback?: boolean
  sandbox?: PluginIframeSandboxToken[]
  proxy?: PluginUiPanelProxyPolicy
}

export interface PluginSettingsField {
  key: string
  type: 'text' | 'password' | 'number' | 'boolean' | 'select' | 'textarea' | 'path' | 'button'
  label: LocalizedString
  description?: LocalizedString
  default?: PluginSettingValue
  placeholder?: string
  scope?: 'global' | 'project'
  buttonLabel?: LocalizedString
  rpcMethod?: string
}

export interface PluginSettingsSchema {
  fields: PluginSettingsField[]
}

export interface PluginToolContext {
  sessionId: string
  workdir: string
  projectId?: string
  signal?: AbortSignal
}

export interface PluginToolAvailabilityContext {
  sessionId?: string
  projectId?: string
  workdir?: string
}

export interface PluginToolResult {
  success: boolean
  output?: string
  error?: string
  metadata?: Record<string, unknown>
}

export interface PluginTool {
  name: string
  description: string
  parameters: Record<string, unknown>
  defaultAgents?: string[]
  available?(context?: PluginToolAvailabilityContext): boolean
  execute(args: Record<string, unknown>, context: PluginToolContext): Promise<PluginToolResult>
}

export interface CommandParameterOption {
  value: string
  label?: string | LocalizedString
  description?: string | LocalizedString
}

export interface CommandParameter {
  name: string
  label?: string | LocalizedString
  description?: string | LocalizedString
  options?: CommandParameterOption[]
}

export interface PluginCommand {
  id: string
  name: string
  prompt: string
  agentMode?: string
  parameters?: CommandParameter[]
}

export interface PluginSkill {
  id: string
  name: string
  description: string
  prompt: string
  group?: string
}

export interface PluginSkillSource {
  id: string
  label: LocalizedString
  load(): Promise<PluginSkill[]> | PluginSkill[]
}

export interface PluginHookPayload {
  event: string
  sessionId: string
  projectId?: string
  timestamp: string
  data: Record<string, unknown>
}

export interface PluginLogger {
  debug(message: string, context?: Record<string, unknown>): void
  info(message: string, context?: Record<string, unknown>): void
  warn(message: string, context?: Record<string, unknown>): void
  error(message: string, context?: Record<string, unknown>): void
}

export interface PluginStorage {
  get(key: string): PluginSettingValue | undefined
  set(key: string, value: PluginSettingValue): void
}

export interface PluginInteractions {
  answerQuestion(callId: string, answer: string, skip?: boolean): boolean
  confirmPath(callId: string, approved: boolean, alwaysAllow?: boolean): boolean
  resumeWorkflow(sessionId: string, choiceId: string): boolean
  getSessionSummary(sessionId: string): {
    sessionId: string
    title: string
    workdir: string
    projectId?: string
    projectName?: string
  } | null
  queueMessage?(
    sessionId: string,
    content: string,
    options?: { priority?: 'asap' | 'completion'; messageKind?: 'user' | 'auto-prompt' },
  ): boolean
}

export interface PluginNotificationRequest {
  title: LocalizedString
  body?: LocalizedString
  level?: 'info' | 'success' | 'warning' | 'error'
  actions?: Array<{ label: LocalizedString; onActivate: PluginActivation }>
}

export interface PluginPanelOpenOptions {
  sessionId?: string
  state?: Record<string, unknown>
  context?: { workdir?: string; projectId?: string }
}

export interface PluginContext {
  readonly id: string
  readonly version: string
  readonly logger: PluginLogger
  readonly storage: PluginStorage
  readonly interactions?: PluginInteractions
  settings(scope?: 'global' | 'project', projectId?: string): Record<string, PluginSettingValue>
  notify(request: PluginNotificationRequest): void
  publish(panelId: string | undefined, key: string, value: unknown, sessionId?: string): void
  openPanel?(panelId: string, options?: PluginPanelOpenOptions): void
  closePanel?(panelId?: string, sessionId?: string): void
}

export interface PluginRegistry {
  readonly context: PluginContext
  registerTool(tool: PluginTool): void
  registerCommand(command: PluginCommand): void
  registerSkillSource(source: PluginSkillSource): void
  registerSettings(schema: PluginSettingsSchema): void
  registerUiAction(action: PluginUiAction): void
  registerUiComponent(component: PluginUiComponent): void
  registerUiBadge(badge: PluginUiBadge): void
  registerUiPanel(panel: PluginUiPanel): void
  registerHook(event: string, handler: (payload: PluginHookPayload) => void | Promise<void>): void
  registerRpc(
    method: string,
    handler: (params: Record<string, unknown>, context: PluginToolContext) => unknown | Promise<unknown>,
  ): void
}
