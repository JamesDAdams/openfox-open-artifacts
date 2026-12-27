# openfox-open-artifacts

OpenFox plugin (`apiVersion: 2`) integrating [Open Artifacts](https://github.com/openartifactsai/open-artifacts) into OpenFox conversations:

- Carries `@openartifactsai/cli` and `@openartifactsai/harness-kit` as **plugin dependencies** (zero OpenFox core coupling).
- Exposes the `Artifact`, `ArtifactData`, and `ArtifactComments` agent tools, `/open-artifacts` slash command, and `open-artifacts` skill guidance.
- Renders artifacts live inside OpenFox's generic docked side panel (`placement: 'side'`, `allowDirectLoopback: true`, safe sandbox allowlist):
  - **Local (`localhost` / `127.0.0.1`)**: loads the Shell directly in the iframe with native `postMessage` and full editor interactivity.
  - **LAN / remote browser**: automatically proxies through OpenFox with a banner and an **Open in browser** link.
- Relays owner comment wakes (`source.from.kind === 'owner'`) straight back into the owning OpenFox session via `context.interactions.queueMessage()`. Non-owner messages are surfaced as notifications only (never injected as user prompts).

## Setup

```bash
npm install
npm run build
npm test
```

Install in OpenFox via **Settings → Plugins** using the local path to this folder. Enable `Artifact`, `ArtifactData`, and `ArtifactComments` in your agent's `allowedTools`.
