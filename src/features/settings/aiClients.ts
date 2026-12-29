import { Bot, Code2, type LucideIcon, MousePointer2, Plug, SquareTerminal } from 'lucide-react'

export interface AiClient {
  name: string
  icon: LucideIcon
  hint: string
  place: string
  setup: (url: string, key: string) => string
}

export const AI_CLIENTS: AiClient[] = [
  {
    name: 'Claude Code',
    icon: SquareTerminal,
    hint: 'Ein Befehl im Terminal',
    place: 'Füg das im Terminal ein und starte Claude Code neu.',
    setup: (url, key) => `claude mcp add --transport http --scope user skinwatch ${url} --header "Authorization: Bearer ${key}"`,
  },
  {
    name: 'Codex',
    icon: Code2,
    hint: 'Ein Eintrag in config.toml',
    place: 'Häng das an die Datei ~/.codex/config.toml an und starte Codex neu.',
    setup: (url, key) => `[mcp_servers.skinwatch]\nurl = "${url}"\nhttp_headers = { Authorization = "Bearer ${key}" }`,
  },
  {
    name: 'Cursor',
    icon: MousePointer2,
    hint: 'Ein Eintrag in mcp.json',
    place: 'Speicher das in der Datei ~/.cursor/mcp.json. Stehen dort schon Server, füg nur „skinwatch“ dazu.',
    setup: (url, key) => JSON.stringify({ mcpServers: { skinwatch: { url, headers: { Authorization: `Bearer ${key}` } } } }, null, 2),
  },
  {
    name: 'Andere KI',
    icon: Plug,
    hint: 'Adresse und Schlüssel',
    place: 'Trag beides als MCP-Server mit „Streamable HTTP“ ein. Der Schlüssel gehört in den Header „Authorization“.',
    setup: (url, key) => `Adresse: ${url}\nAuthorization: Bearer ${key}`,
  },
]

export const iconOfClient = (name: string) => AI_CLIENTS.find((client) => client.name === name)?.icon ?? Bot
