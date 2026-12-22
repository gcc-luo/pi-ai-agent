export type WorkBeatLevel = 1 | 2 | 3 | 4;

export type ToolVerb =
  | "read"
  | "search"
  | "list"
  | "edit"
  | "create"
  | "delete"
  | "run"
  | "verify"
  | "browser"
  | "computer"
  | "use";

export type ExplorationKind = "read" | "search" | "list";

export interface EditedFileRef {
  path: string;
  fileName: string;
}

export interface ToolDescriptor {
  toolName: string;
  verb: ToolVerb;
  level: WorkBeatLevel;
  target: string;
  exploration: ExplorationKind | null;
  readKey: string | null;
  editedFile: EditedFileRef | null;
}

export type ToolResultState = "running" | "completed" | "empty" | "error";

function stringArg(args: unknown, keys: string[]): string {
  if (!args || typeof args !== "object") return "";
  const record = args as Record<string, unknown>;
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function commandFromArgs(args: unknown): string {
  return stringArg(args, ["command", "cmd"]).toLowerCase();
}

export function normalizePathKey(rawPath: string | null | undefined): string | null {
  const trimmed = rawPath?.trim();
  if (!trimmed) return null;
  const slashPath = trimmed.replace(/\\/g, "/");
  const isUnc = /^\/\/[^/]/.test(slashPath);
  const isAbsolute = !isUnc && slashPath.startsWith("/");
  const prefix = isUnc ? "//" : isAbsolute ? "/" : "";
  const body = prefix ? slashPath.slice(prefix.length) : slashPath;
  const segments: string[] = [];
  for (const segment of body.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === ".." && segments.length > 0 && segments[segments.length - 1] !== "..") {
      segments.pop();
      continue;
    }
    if (segment === ".." && prefix) continue;
    segments.push(segment);
  }
  const normalized = `${prefix}${segments.join("/")}`;
  if (!normalized) return null;
  return /^[A-Za-z]:\//.test(normalized) ? normalized.toLowerCase() : normalized;
}

function fileNameFromPath(path: string): string {
  const normalized = path.replace(/\\/g, "/").replace(/\/+$/, "");
  const index = normalized.lastIndexOf("/");
  return index >= 0 ? normalized.slice(index + 1) : normalized;
}

function compactTarget(raw: string): string {
  const singleLine = raw.replace(/\s+/g, " ").trim();
  return singleLine.length > 120 ? `${singleLine.slice(0, 117)}…` : singleLine;
}

export function describeToolCall(name: string, args: unknown): ToolDescriptor {
  const lower = name.toLowerCase();
  const command = commandFromArgs(args);

  let verb: ToolVerb = "use";
  let level: WorkBeatLevel = 3;
  let exploration: ExplorationKind | null = null;
  let target = "";
  let editedFile: EditedFileRef | null = null;

  const filePathArg = stringArg(args, ["file_path", "path", "filename", "name"]);

  if (lower.startsWith("browser_")) {
    verb = "browser";
    level = 3;
    target = stringArg(args, ["url", "query", "text"]);
  } else if (lower.startsWith("computer_")) {
    verb = "computer";
    level = 3;
    target = stringArg(args, ["app", "action", "text"]);
  } else if (/delete_file|remove_file|unlink/.test(lower)) {
    verb = "delete";
    level = 4;
    target = filePathArg;
  } else if (/write_file|create_file|^write$/.test(lower)) {
    verb = "create";
    level = 4;
    target = filePathArg;
  } else if (/edit|patch|modify|update_file|replace/.test(lower)) {
    verb = "edit";
    level = 4;
    target = filePathArg;
  } else if (/read|cat|open_file|view_file/.test(lower)) {
    verb = "read";
    level = 2;
    exploration = "read";
    target = filePathArg;
  } else if (/^(ls|list|list_dir|list_files)$|list_dir|list_files/.test(lower)) {
    verb = "list";
    level = 2;
    exploration = "list";
    target = stringArg(args, ["path", "dir", "directory", "pattern"]);
  } else if (/search|find|grep|glob|ripgrep/.test(lower)) {
    verb = "search";
    level = 2;
    exploration = "search";
    target = stringArg(args, ["pattern", "query", "path", "glob"]);
  } else if (/bash|shell|command|exec/.test(lower)) {
    target = stringArg(args, ["command", "cmd"]);
    if (/(^|\s)(pnpm|npm|yarn|vitest|jest|pytest|cargo\s+test|go\s+test|tsc)(\s|$)|vite\s+build/.test(command)) {
      verb = "verify";
      level = 3;
    } else if (/(apply_patch|sed\s+-i|set-content|add-content|new-item|remove-item|move-item)/.test(command)) {
      verb = "edit";
      level = 4;
    } else if (/(^|[;&|]\s*)(rg|grep|find|fd|select-string)(\s|$)/.test(command)) {
      verb = "search";
      level = 2;
      exploration = "search";
    } else if (/(^|[;&|]\s*)(ls|dir|get-childitem)(\s|$)/.test(command)) {
      verb = "list";
      level = 2;
      exploration = "list";
    } else if (/(^|[;&|]\s*)(cat|type|get-content)(\s|$)/.test(command)) {
      verb = "read";
      level = 2;
      exploration = "read";
    } else {
      verb = "run";
      level = 3;
    }
  }

  if (!target) {
    target = stringArg(args, [
      "file_path",
      "path",
      "command",
      "cmd",
      "pattern",
      "query",
      "url",
      "name",
      "task",
    ]);
  }

  if (level === 4 && filePathArg) {
    const normalized = filePathArg.replace(/\\/g, "/");
    editedFile = {
      path: normalized,
      fileName: fileNameFromPath(normalized),
    };
  }

  const readKey = exploration === "read" && filePathArg ? normalizePathKey(filePathArg) : null;

  return {
    toolName: name,
    verb,
    level,
    target: compactTarget(target),
    exploration,
    readKey,
    editedFile,
  };
}

export function extractToolResultText(result: unknown): string {
  if (result === undefined || result === null) return "";
  if (typeof result === "string") return result;
  if (Array.isArray(result)) {
    return result.map(extractToolResultText).filter(Boolean).join("\n");
  }
  if (typeof result === "object") {
    const record = result as Record<string, unknown>;
    if (typeof record.content === "string") return record.content;
    if (Array.isArray(record.content)) {
      if (record.content.length === 0) return "";
      const textParts = record.content.filter((part): part is { text: string } =>
        Boolean(part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string"),
      );
      if (textParts.length === record.content.length) {
        return textParts.map((part) => part.text).join("\n");
      }
      const joined = textParts.map((part) => part.text).join("\n");
      if (joined) return joined;
    }
    try {
      return JSON.stringify(result, null, 2);
    } catch {
      return String(result);
    }
  }
  return String(result);
}

export function resolveToolResultState(
  status: "running" | "complete",
  result: unknown,
): ToolResultState {
  if (status === "running") return "running";
  if (result && typeof result === "object" && (result as { isError?: unknown }).isError === true) {
    return "error";
  }
  const text = extractToolResultText(result);
  return text.trim().length > 0 ? "completed" : "empty";
}
