/**
 * Turns the JSON event streams of headless coding agents into short progress lines. Pure functions.
 */
const one = (s: string, n = 160) => s.replace(/\s+/g, " ").trim().slice(0, n);

function relative(cwd: string) {
  return (p: unknown) => {
    const s = String(p ?? "");
    return cwd && s.startsWith(cwd) ? s.slice(cwd.length).replace(/^\/+/, "") : s;
  };
}

interface ClaudeBlock {
  type?: string;
  name?: string;
  text?: string;
  input?: Record<string, unknown>;
}
export interface ClaudeEvent {
  type?: string;
  subtype?: string;
  message?: { content?: ClaudeBlock[] | string };
}

/** One `claude -p --output-format stream-json` event -> progress lines. */
export function describeClaudeEvent(e: ClaudeEvent, cwd = ""): string[] {
  const rel = relative(cwd);
  if (e.type !== "assistant" || !Array.isArray(e.message?.content)) return [];
  const out: string[] = [];
  for (const b of e.message.content) {
    const i = b.input ?? {};
    if (b.type === "text" && b.text?.trim()) out.push(`note: ${one(b.text)}`);
    else if (b.type === "tool_use") {
      switch (b.name) {
        case "Edit":
        case "MultiEdit":
        case "Write":
          out.push(`edit ${rel(i.file_path)}`);
          break;
        case "Read":
          out.push(`read ${rel(i.file_path)}`);
          break;
        case "Glob":
        case "Grep":
          out.push(`search ${one(String(i.pattern ?? ""), 80)}`);
          break;
        case "Bash":
          out.push(`run ${one(String(i.command ?? ""), 140)}`);
          break;
        default:
          if (b.name) out.push(`use ${b.name}`);
      }
    }
  }
  return out;
}

interface CodexItem {
  type?: string;
  text?: string;
  command?: string;
  changes?: { path?: string }[];
}
export interface CodexEvent {
  type?: string;
  item?: CodexItem;
  usage?: { input_tokens?: number; output_tokens?: number };
  error?: { message?: string };
  message?: string;
}

/** One `codex exec --json` event -> progress lines, worded like the Claude ones. */
export function describeCodexEvent(e: CodexEvent, cwd = ""): string[] {
  const rel = relative(cwd);
  const i = e.item;
  if (e.type === "item.started" && i?.type === "command_execution") return [`run ${one(String(i.command ?? ""), 140)}`];
  if (e.type !== "item.completed" || !i) return [];
  if (i.type === "agent_message") return i.text?.trim() ? [`note: ${one(i.text)}`] : [];
  if (i.type === "file_change") return (i.changes ?? []).map((c) => `edit ${rel(c.path)}`);
  return [];
}

/** Splits a stream into complete lines and hands each parsed JSON object to `onEvent`. */
export function jsonLines(onEvent: (e: Record<string, unknown>) => void): (line: string) => void {
  return (line) => {
    const t = line.trim();
    if (!t.startsWith("{")) return;
    try {
      onEvent(JSON.parse(t) as Record<string, unknown>);
    } catch {
      /* not JSON: ignore */
    }
  };
}
