import type { TriggerKey } from "./types.ts";

const COMMAND_TOOLS = new Set([
  "run_command",
  "command_status",
  "send_command_input",
  "bash",
  "shell",
  "shell_exec",
  "terminal",
  "powershell",
  "exec_command",
]);

const EDIT_TOOLS = new Set([
  "edit_file",
  "write_file",
  "write_to_file",
  "replace_file_content",
  "multi_replace_file_content",
  "apply_patch",
  "patch_file",
  "str_replace_editor",
]);

const BROWSER_TOOLS = new Set([
  "browser",
  "browser_subagent",
  "chrome-devtools",
  "chrome_devtools",
  "navigate_page",
  "click",
  "take_screenshot",
  "take_snapshot",
  "fill",
  "hover",
  "evaluate_script",
]);

const SUBAGENT_TOOLS = new Set([
  "invoke_subagent",
  "run_workflow",
  "spawn_agent",
]);

const SEARCH_TOOLS = new Set([
  "search_web",
  "grep_search",
  "find_by_name",
  "read_url_content",
  "batch_search",
  "ripgrep",
]);

const MCP_TOOLS = new Set([
  "call_mcp_tool",
  "read_resource",
  "list_resources",
]);

const SPECIFIC_TEST_RUNNER_RE =
  /\b(pytest|vitest|jest|cargo\s+test|go\s+test|npm(?:\.cmd)?\s+test)\b|--test\b/i;
const GENERIC_TEST_RE =
  /\b(test|pytest|vitest|jest|cargo\s+test|go\s+test|npm(?:\.cmd)?\s+test)\b/i;
const GIT_CMD_RE = /\bgit\b/i;

function extractCommandString(toolInput: unknown): string {
  if (typeof toolInput === "string") {
    return toolInput;
  }
  if (toolInput && typeof toolInput === "object" && !Array.isArray(toolInput)) {
    const obj = toolInput as Record<string, unknown>;
    for (const key of [
      "CommandLine",
      "commandLine",
      "command_line",
      "command",
      "cmd",
      "script",
    ] as const) {
      const val = obj[key];
      if (typeof val === "string" && val.trim().length > 0) {
        return val;
      }
    }
  }
  return "";
}

/**
 * Classifies a tool invocation into a specific `TriggerKey` using tool name
 * and (for shell commands) command arguments (`git`, `test` runners).
 */
export function classifyHookToolTrigger(
  rawName: string,
  toolInput?: unknown,
): TriggerKey | null {
  const lower = rawName.trim().toLowerCase();
  if (!lower) return null;

  const lastSegment = lower.split(/[:/]/).pop() ?? lower;

  if (lower === "exit_plan_mode" || lastSegment === "exit_plan_mode") {
    return "planReady";
  }

  if (
    lower === "swarm" ||
    lastSegment === "swarm" ||
    lower === "post_message" ||
    lastSegment === "post_message" ||
    lower.startsWith("swarm:") ||
    lower.startsWith("swarm_")
  ) {
    return "swarmActivity";
  }

  // Browser checked BEFORE subagent so "browser_subagent" maps to toolCall:browser.
  if (
    BROWSER_TOOLS.has(lower) ||
    BROWSER_TOOLS.has(lastSegment) ||
    lower.includes("chrome-devtools") ||
    lower.includes("chrome_devtools") ||
    lower.includes("browser_subagent") ||
    lower.startsWith("browser_") ||
    lower.startsWith("browser.") ||
    lower.startsWith("browser:") ||
    lower.startsWith("chrome_") ||
    lower.startsWith("chrome.") ||
    lower.startsWith("chrome:")
  ) {
    return "toolCall:browser";
  }

  if (
    COMMAND_TOOLS.has(lower) ||
    COMMAND_TOOLS.has(lastSegment) ||
    lower.includes("run_command") ||
    lower.endsWith("_bash") ||
    lower.endsWith("_shell") ||
    lower.endsWith("_terminal")
  ) {
    const cmdStr = extractCommandString(toolInput);
    if (cmdStr) {
      if (SPECIFIC_TEST_RUNNER_RE.test(cmdStr)) {
        return "toolCall:test";
      }
      if (GIT_CMD_RE.test(cmdStr)) {
        return "toolCall:git";
      }
      if (GENERIC_TEST_RE.test(cmdStr)) {
        return "toolCall:test";
      }
    }
    return "toolCall:command";
  }

  if (
    EDIT_TOOLS.has(lower) ||
    EDIT_TOOLS.has(lastSegment) ||
    lower.includes("replace_file_content") ||
    lower.includes("edit_file") ||
    lower.includes("write_file")
  ) {
    return "toolCall:edit";
  }

  if (
    SUBAGENT_TOOLS.has(lower) ||
    SUBAGENT_TOOLS.has(lastSegment) ||
    lower.includes("invoke_subagent") ||
    lower.includes("run_workflow")
  ) {
    return "toolCall:subagent";
  }

  if (
    SEARCH_TOOLS.has(lower) ||
    SEARCH_TOOLS.has(lastSegment) ||
    lower.includes("search_web") ||
    lower.includes("grep_search") ||
    lower.includes("find_by_name")
  ) {
    return "toolCall:search";
  }

  if (
    MCP_TOOLS.has(lower) ||
    MCP_TOOLS.has(lastSegment) ||
    lower.startsWith("mcp_") ||
    lower.startsWith("mcp:") ||
    lower.includes("call_mcp_tool")
  ) {
    return "toolCall:mcp";
  }

  return null;
}
