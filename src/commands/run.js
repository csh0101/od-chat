import { parse, required } from "../args.js";
import { resolveConfig } from "../config.js";
import { runArtifacts, runStatus } from "../api.js";
import { watchRun } from "../sse.js";
import { emit } from "../output.js";
import { ExitCode, usageError } from "../errors.js";

export async function watchWithContext(config, runId, ctx, after) {
  const result = await watchRun(config, runId, {
    after,
    signal: ctx.signal,
    onEvent(event) {
      let summary = "";
      try {
        const data = JSON.parse(event.data);
        summary = data.status || data.type || data.label || "";
      } catch {
        summary = event.data;
      }
      emit(ctx, "run.event", { runId, id: event.id, event: event.event, data: event.data }, `${event.id || "-"} ${event.event}${summary ? ` ${summary}` : ""}`);
    },
  });
  emit(ctx, "run.terminal", result, `Run ${runId} ${result.status}.`);
  return ["failed", "canceled"].includes(result.status) ? ExitCode.RUN_FAILED : 0;
}

export async function runCommand(args, context) {
  const [subcommand, ...rest] = args;
  const { values, positionals } = parse(rest, { after: { type: "string" } });
  const runId = required(positionals[0], "run-id");
  if (positionals.length > 1) throw usageError(`Unexpected argument: ${positionals[1]}`);
  const config = resolveConfig(values, context.env);
  const ctx = { ...context, json: values.json };

  if (subcommand === "status") {
    const run = await runStatus(config, runId, context.signal);
    emit(ctx, "run.status", { run }, `Run ${run.id}: ${run.status ?? "unknown"}\nProject: ${run.projectId ?? "-"}\nConversation: ${run.conversationId ?? "-"}`);
    return 0;
  }

  if (subcommand === "artifacts") {
    const result = await runArtifacts(config, runId, context.signal);
    emit(ctx, "run.artifacts", result, result.artifacts.length
      ? result.artifacts.map((artifact) => `${artifact.file ?? "-"}\t${artifact.title ?? artifact.kind ?? "artifact"}`).join("\n")
      : "No artifacts.");
    return 0;
  }

  if (subcommand === "watch") {
    const after = values.after;
    if (after !== undefined && !/^\d+$/.test(after)) throw usageError("--after must be a numeric event ID.");
    return watchWithContext(config, runId, ctx, after);
  }

  throw usageError("Usage: od-chat run <status|watch|artifacts> <run-id> [--json]");
}
