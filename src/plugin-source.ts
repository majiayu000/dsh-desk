export interface ParsedPluginInstallInput {
  operand: string
  fromCommand: boolean
}

const PLUGIN_ADD_PREFIX =
  /(?:^|[^A-Za-z0-9._-])dsh(?:\.exe)?\s+plugin(?:\s+--profile\s+[A-Za-z]+)?\s+add\s+/i

function cleanOperand(value: string): string {
  // An explicit local path is already an operand: trailing dots or parentheses
  // can name a different directory (for example, file:.. or ./plugin(v2)).
  if (/^(?:file:|\.{1,2}(?:[\\/]|$)|[\\/]|[a-z]:[\\/])/i.test(value)) return value
  return value.replace(/[.,;:)]+$/g, '')
}

function parseAddOperand(rest: string): string | null {
  const value = rest.trimStart()
  if (!value) return null

  // The shell passes file:"/path with spaces" as one operand, just like "file:/path with spaces".
  const prefix = /^file:(?=["'])/i.exec(value)?.[0] ?? ''
  const quote = value[prefix.length]
  if (quote === "'" || quote === '"' || quote === '`') {
    const start = prefix.length + 1
    const end = value.indexOf(quote, start)
    const quoted = value.slice(start, end === -1 ? undefined : end)
    const inner = prefix ? quoted : quoted.trim()
    return inner.length > 0 ? prefix + inner : null
  }

  // Only shell-style local paths opt into backslash quoting. Windows drive and
  // UNC operands keep their literal separators; raw inputs never reach here.
  if (/^(?:file:)?(?:\.{1,2}\/|\/(?!\/))/i.test(value)) {
    const token = value.match(/^(?:\\[^\r\n]|[^\s'"`\\]|\\$)+/)?.[0]
    if (token && /\\[ \t()]/.test(token)) return token.replace(/\\([^\r\n])/g, '$1')
  }

  const token = value.match(/^[^\s'"`]+/)?.[0]
  if (!token) return null
  const operand = cleanOperand(token)
  return operand.length > 0 ? operand : null
}

export function parsePluginInstallInput(raw: string): ParsedPluginInstallInput {
  const value = raw.trim()
  if (!value) {
    return { operand: '', fromCommand: false }
  }

  const match = PLUGIN_ADD_PREFIX.exec(value)
  if (match) {
    const operand = parseAddOperand(value.slice(match.index + match[0].length))
    if (operand) {
      return { operand, fromCommand: true }
    }
  }

  return { operand: value, fromCommand: false }
}

export function clipboardPluginSource(raw: string): string | null {
  const parsed = parsePluginInstallInput(raw)
  if (!parsed.fromCommand || parsed.operand.length === 0) {
    return null
  }
  return parsed.operand
}
