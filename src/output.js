import { CliError, ExitCode } from "./errors.js";

export function emit(ctx, type, data, human) {
  if (ctx.json) {
    ctx.stdout.write(`${JSON.stringify({ type, ...data })}\n`);
  } else if (human) {
    ctx.stdout.write(`${human}\n`);
  }
}

export function emitError(ctx, error) {
  const normalized = error instanceof CliError
    ? error
    : new CliError(error instanceof Error ? error.message : String(error));
  if (ctx.json) {
    ctx.stderr.write(`${JSON.stringify({
      type: "error",
      code: normalized.code,
      message: normalized.message,
      ...(normalized.details ? { details: normalized.details } : {}),
    })}\n`);
  } else {
    ctx.stderr.write(`od-chat: ${normalized.message}\n`);
    if (normalized.details?.clientRequestId) {
      ctx.stderr.write(`Client request ID: ${normalized.details.clientRequestId}\n`);
    }
    if (normalized.code === "CONNECTION") {
      ctx.stderr.write("Check that OpenDesign is running and set OD_DAEMON_URL to its current loopback address.\n");
    }
  }
  return normalized.exitCode ?? ExitCode.API;
}

export function formatBytes(bytes) {
  return `${bytes} byte${bytes === 1 ? "" : "s"}`;
}
