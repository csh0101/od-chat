import { runStatus } from "./api.js";
import { endpoint } from "./http.js";
import { workspaceHeaders } from "./config.js";
import { CliError, ExitCode, connectionError } from "./errors.js";

const TERMINAL = new Set(["succeeded", "failed", "canceled"]);

export function terminalStatus(event) {
  if (event.event !== "end" || typeof event.data !== "string") return null;
  try {
    const data = JSON.parse(event.data);
    const status = data?.status || data?.run?.status;
    return TERMINAL.has(status) ? status : null;
  } catch {
    return null;
  }
}

export function createSseParser(onEvent) {
  let buffer = "";
  let id = null;
  let event = "";
  let data = [];

  function dispatch() {
    if (data.length > 0) {
      onEvent({ id, event: event || "message", data: data.join("\n") });
    }
    id = null;
    event = "";
    data = [];
  }

  function line(value) {
    if (value === "") return dispatch();
    if (value.startsWith(":")) return;
    const colon = value.indexOf(":");
    const field = colon === -1 ? value : value.slice(0, colon);
    let fieldValue = colon === -1 ? "" : value.slice(colon + 1);
    if (fieldValue.startsWith(" ")) fieldValue = fieldValue.slice(1);
    if (field === "id") id = fieldValue;
    else if (field === "event") event = fieldValue;
    else if (field === "data") data.push(fieldValue);
  }

  function consume(final = false) {
    while (true) {
      const lf = buffer.indexOf("\n");
      const cr = buffer.indexOf("\r");
      let index = -1;
      if (lf !== -1 && cr !== -1) index = Math.min(lf, cr);
      else index = Math.max(lf, cr);
      if (index === -1) return;
      if (buffer[index] === "\r" && index === buffer.length - 1 && !final) return;
      const current = buffer.slice(0, index);
      const length = buffer[index] === "\r" && buffer[index + 1] === "\n" ? 2 : 1;
      buffer = buffer.slice(index + length);
      line(current);
    }
  }

  return {
    push(chunk) {
      buffer += chunk;
      consume(false);
    },
    end() {
      // EOF without a blank-line event boundary is an incomplete event.
      buffer = "";
      id = null;
      event = "";
      data = [];
    },
  };
}

function abortLink(signal, controller) {
  if (!signal) return () => {};
  const abort = () => controller.abort(signal.reason);
  if (signal.aborted) abort();
  else signal.addEventListener("abort", abort, { once: true });
  return () => signal.removeEventListener("abort", abort);
}

async function sleep(ms, signal) {
  await new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    if (!signal) return;
    const onAbort = () => {
      clearTimeout(timer);
      reject(new CliError("Interrupted", { code: "INTERRUPTED", exitCode: ExitCode.INTERRUPTED }));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

async function readChunk(reader, timeoutMs) {
  let timer;
  try {
    return await Promise.race([
      reader.read(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("SSE inactivity timeout")), timeoutMs);
      }),
    ]);
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export async function watchRun(config, runId, options = {}) {
  let cursor = options.after ?? null;
  let failures = 0;
  let firstRequest = true;
  const idleTimeoutMs = options.idleTimeoutMs ?? 60_000;

  while (true) {
    if (options.signal?.aborted) {
      throw new CliError("Interrupted", { code: "INTERRUPTED", exitCode: ExitCode.INTERRUPTED });
    }
    const controller = new AbortController();
    const unlink = abortLink(options.signal, controller);
    const timer = setTimeout(() => controller.abort(new Error("SSE connection timeout")), 10_000);
    let terminal = null;

    try {
      const url = endpoint(config, `/api/runs/${encodeURIComponent(runId)}/events`);
      const headers = { accept: "text/event-stream", ...workspaceHeaders(config) };
      if (cursor) {
        if (firstRequest && options.after !== undefined) url.searchParams.set("after", cursor);
        else headers["Last-Event-ID"] = cursor;
      }
      const response = await fetch(url, {
        headers,
        redirect: "error",
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!response.ok) throw new Error(`SSE returned HTTP ${response.status}`);
      if (!response.body) throw new Error("SSE response has no body");
      firstRequest = false;

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      const parser = createSseParser((event) => {
        if (event.id !== null) cursor = event.id;
        options.onEvent?.(event);
        terminal = terminalStatus(event) || terminal;
      });

      while (!terminal) {
        const { done, value } = await readChunk(reader, idleTimeoutMs);
        if (done) break;
        parser.push(decoder.decode(value, { stream: true }));
      }
      if (terminal) await reader.cancel().catch(() => {});
      parser.push(decoder.decode());
      parser.end();
      failures = 0;
      if (terminal) return { status: terminal, cursor };
    } catch (error) {
      if (options.signal?.aborted) {
        throw new CliError("Interrupted", { code: "INTERRUPTED", exitCode: ExitCode.INTERRUPTED });
      }
      failures += 1;
      if (failures > 3) {
        throw connectionError(`Lost OpenDesign event stream for run ${runId}: ${error.message}`, error);
      }
    } finally {
      clearTimeout(timer);
      unlink();
    }

    const status = await runStatus(config, runId, options.signal);
    if (TERMINAL.has(status.status)) return { status: status.status, cursor };
    await sleep(Math.min(250 * 2 ** Math.max(0, failures - 1), 2000), options.signal);
  }
}
