import { CliError, ExitCode, connectionError } from "./errors.js";
import { workspaceHeaders } from "./config.js";

const MAX_ERROR_BODY = 4096;

export function endpoint(config, path) {
  return new URL(`${config.baseUrl}${path}`);
}

export async function request(config, path, options = {}) {
  const timeout = AbortSignal.timeout(options.timeoutMs ?? 10_000);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  const headers = {
    accept: "application/json",
    ...workspaceHeaders(config),
    ...options.headers,
  };
  if (options.body !== undefined) headers["content-type"] = "application/json";

  let response;
  try {
    response = await fetch(endpoint(config, path), {
      method: options.method ?? "GET",
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      redirect: "error",
      signal,
    });
  } catch (error) {
    throw connectionError(`Cannot reach OpenDesign at ${config.baseUrl}: ${error.message}`, error);
  }

  let text;
  try {
    text = await response.text();
  } catch (error) {
    throw connectionError(`OpenDesign response body could not be read from ${config.baseUrl}: ${error.message}`, error);
  }
  if (!response.ok) {
    let detail = "";
    try {
      const parsed = JSON.parse(text.slice(0, MAX_ERROR_BODY));
      detail = parsed.error?.message || parsed.error || parsed.message || text;
    } catch {
      detail = text;
    }
    const suffix = detail ? `: ${String(detail).slice(0, MAX_ERROR_BODY)}` : "";
    throw new CliError(`OpenDesign returned HTTP ${response.status}${suffix}`, {
      code: response.status === 409 ? "IDEMPOTENCY_CONFLICT" : "HTTP_ERROR",
      exitCode: response.status === 409 ? ExitCode.IDEMPOTENCY_CONFLICT : ExitCode.API,
      status: response.status,
    });
  }

  if (options.expectedStatus !== undefined && response.status !== options.expectedStatus) {
    throw new CliError(`OpenDesign returned HTTP ${response.status}; expected ${options.expectedStatus}.`, {
      code: "UNEXPECTED_STATUS",
      exitCode: ExitCode.API,
      status: response.status,
    });
  }

  if (options.raw) return text;
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new CliError(`OpenDesign returned malformed JSON for ${path}.`, {
      code: "MALFORMED_RESPONSE",
      exitCode: ExitCode.API,
      cause: error,
    });
  }
}
