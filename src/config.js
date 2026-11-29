import { ExitCode, CliError } from "./errors.js";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

export function resolveConfig(options = {}, env = {}) {
  const explicit = options["daemon-url"];
  const inherited = env.OD_DAEMON_URL;
  const raw = explicit || inherited || "http://127.0.0.1:7456";
  const source = explicit ? "flag" : inherited ? "environment" : "default";

  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new CliError(`Invalid daemon URL: ${raw}`, { code: "INVALID_DAEMON_URL", exitCode: ExitCode.USAGE });
  }

  if (url.protocol !== "http:" || !LOOPBACK_HOSTS.has(url.hostname)) {
    throw new CliError("The daemon URL must use HTTP on a loopback host (127.0.0.1, localhost, or ::1).", {
      code: "NON_LOOPBACK_DAEMON",
      exitCode: ExitCode.USAGE,
    });
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new CliError("The daemon URL must not contain credentials, a query string, or a fragment.", {
      code: "INVALID_DAEMON_URL",
      exitCode: ExitCode.USAGE,
    });
  }

  const workspaceId = options.workspace || env.OD_WORKSPACE_ID || null;
  const workspaceMemberId = options["workspace-member"] || env.OD_WORKSPACE_MEMBER_ID || null;
  if (Boolean(workspaceId) !== Boolean(workspaceMemberId)) {
    throw new CliError("Workspace and workspace-member must be provided together.", {
      code: "INCOMPLETE_WORKSPACE",
      exitCode: ExitCode.USAGE,
    });
  }

  return {
    baseUrl: url.href.replace(/\/+$/, ""),
    source,
    workspaceId,
    workspaceMemberId,
  };
}

export function workspaceHeaders(config) {
  if (!config.workspaceId) return {};
  return {
    "x-od-workspace-id": config.workspaceId,
    "x-od-workspace-member-id": config.workspaceMemberId,
  };
}
