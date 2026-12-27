# AGENTS.md — openfox-open-artifacts

- **Role**: OpenFox plugin (`apiVersion: 2`) bridging OpenFox sessions with the local Open Artifacts daemon (`@openartifactsai/cli` + `@openartifactsai/harness-kit`).
- **Build / Test**:
  - `npm install && npm run typecheck && npm run build && npm test`
- **Architecture**:
  - `src/runtime.ts`: resolves bundled `@openartifactsai/cli` runtime (or settings override) and `embed.origins`.
  - `src/manager.ts`: manages `Harness` connection, session attach/status sync, `open` → `context.openPanel(VIEWER_PANEL_ID)`, and `wake` → owner-only `context.interactions.queueMessage()`.
  - `src/metadata.ts`: builds generic `metadata.pluginMetadata` cards with **Open beside chat** / **Open in browser** actions.
  - `src/index.ts`: registers settings, tools, command, skill, hooks, side panels, header action/badge, and RPC methods.
- **Security invariant**: Only inject a wake's text into the session user queue when the sender is the owner (`source.from.kind === 'owner'`). Anything else becomes a notification only.
- **Core boundary**: Never add Open Artifacts-specific code to `openfox/`. All UI uses generic OpenFox seams (`placement: 'side'`, `allowDirectLoopback`, `PluginInteractions.queueMessage`, `PluginMetadataView` actions).
