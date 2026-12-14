// The agent families the bridge can drive, by kind. Each adapter turns its CLI's own protocol into
// the chat events of lib/protocol.js and pane commands into that CLI's input (lib/claude.js describes
// the shape). The bridge knows nothing else about them.
import { createClaude, CLAUDE_APP } from './claude.js'
import { createCodex, CODEX_APP } from './codex.js'
import { createAgy, AGY_APP } from './agy.js'

export const ADAPTERS = {
  claude: { app: CLAUDE_APP, create: createClaude },
  codex: { app: CODEX_APP, create: createCodex },
  antigravity: { app: AGY_APP, create: createAgy },
}
