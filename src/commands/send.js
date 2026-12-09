import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parse, required, optionalString } from "../args.js";
import { resolveConfig } from "../config.js";
import { startRun } from "../api.js";
import { resolveTarget, resolveDesignSystem } from "../resolve.js";
import { emit, formatBytes } from "../output.js";
import { CliError, ExitCode } from "../errors.js";
import { watchWithContext } from "./run.js";

async function promptInput(values, ctx) {
  const sources = [values.message, values["message-file"], values["prompt-file"]].filter((value) => value !== undefined);
  if (sources.length !== 1) {
    throw new CliError("Provide exactly one of --message, --message-file, or --prompt-file.", {
      code: "USAGE",
      exitCode: ExitCode.USAGE,
    });
  }
  if (values.message !== undefined) return values.message;
  const file = values["message-file"] ?? values["prompt-file"];
  if (file === "-") {
    let text = "";
    for await (const chunk of ctx.stdin) text += chunk;
    return text;
  }
  return readFile(resolve(ctx.cwd, file), "utf8");
}

function unknownOutcome(error, clientRequestId) {
  if (error instanceof CliError && error.status === 409) return error;
  if (error instanceof CliError && error.status >= 400 && error.status < 500) return error;
  return new CliError("The send outcome is unknown. Do not retry with a new client request ID; inspect OpenDesign first.", {
    code: "OUTCOME_UNKNOWN",
    exitCode: ExitCode.OUTCOME_UNKNOWN,
    details: { clientRequestId },
    cause: error,
  });
}

export async function sendCommand(args, context) {
  const { values, positionals } = parse(args, {
    project: { type: "string" },
    conversation: { type: "string" },
    message: { type: "string" },
    "message-file": { type: "string" },
    "prompt-file": { type: "string" },
    agent: { type: "string" },
    model: { type: "string" },
    "service-tier": { type: "string" },
    "design-system": { type: "string" },
    locale: { type: "string" },
    "client-request-id": { type: "string" },
    follow: { type: "boolean", default: false },
    "dry-run": { type: "boolean", default: false },
  });
  if (positionals.length) throw new CliError(`Unexpected argument: ${positionals[0]}`, { code: "USAGE", exitCode: ExitCode.USAGE });

  const projectSelector = required(values.project, "project");
  const conversationSelector = required(values.conversation, "conversation");
  const config = resolveConfig(values, context.env);
  const ctx = { ...context, json: values.json };
  const message = await promptInput(values, context);
  if (!message.trim()) throw new CliError("The message must not be empty.", { code: "EMPTY_MESSAGE", exitCode: ExitCode.USAGE });

  const target = await resolveTarget(config, projectSelector, conversationSelector, context.signal);
  const designSystemSelector = optionalString(values["design-system"], "design-system");
  const designSystem = designSystemSelector !== undefined
    ? await resolveDesignSystem(config, designSystemSelector, context.signal)
    : null;
  const locale = optionalString(values.locale, "locale");
  const clientRequestId = optionalString(values["client-request-id"], "client-request-id") ?? context.uuid();
  const prepared = {
    daemon: config.baseUrl,
    projectId: target.project.id,
    projectName: target.project.name ?? null,
    conversationId: target.conversation.id,
    conversationTitle: target.conversation.title ?? null,
    workspaceId: config.workspaceId,
    workspaceMemberId: config.workspaceMemberId,
    designSystemId: designSystem?.id ?? null,
    designSystemTitle: designSystem?.title ?? null,
    locale: locale ?? null,
    clientRequestId,
    messageBytes: Buffer.byteLength(message),
    dryRun: values["dry-run"],
  };
  emit(ctx, "send.prepared", prepared,
    `Target: ${prepared.projectName} / ${prepared.conversationTitle}\nProject: ${prepared.projectId}\nConversation: ${prepared.conversationId}\nDesign system: ${prepared.designSystemId ?? "(project default)"}${prepared.designSystemTitle ? ` — ${prepared.designSystemTitle}` : ""}\nClient request ID: ${clientRequestId}\nMessage: ${formatBytes(prepared.messageBytes)}`);

  if (values["dry-run"]) return 0;

  const input = {
    projectId: target.project.id,
    conversationId: target.conversation.id,
    message,
    clientRequestId,
    ...(values.agent ? { agentId: values.agent } : {}),
    ...(values.model ? { model: values.model } : {}),
    ...(values["service-tier"] ? { serviceTier: values["service-tier"] } : {}),
    ...(designSystem ? { designSystemId: designSystem.id } : {}),
    ...(locale !== undefined ? { locale } : {}),
  };

  let accepted;
  try {
    accepted = await startRun(config, input, context.signal);
  } catch (error) {
    throw unknownOutcome(error, clientRequestId);
  }

  if (!accepted || typeof accepted !== "object" || typeof accepted.runId !== "string" || !accepted.runId
    || accepted.conversationId !== target.conversation.id || accepted.clientRequestId !== clientRequestId) {
    throw new CliError("OpenDesign's acceptance response failed identity validation; the send outcome is unknown and was not retried.", {
      code: "OUTCOME_UNKNOWN",
      exitCode: ExitCode.OUTCOME_UNKNOWN,
      details: { clientRequestId, expectedConversationId: target.conversation.id, returnedConversationId: accepted?.conversationId ?? null },
    });
  }

  emit(ctx, "send.accepted", {
    ...prepared,
    runId: accepted.runId,
    assistantMessageId: accepted.assistantMessageId ?? null,
    reused: accepted.reused ?? false,
    resumed: accepted.resumed ?? false,
  }, `Run accepted: ${accepted.runId}\nReused: ${accepted.reused ?? false}\nResumed: ${accepted.resumed ?? false}`);

  if (values.follow) return watchWithContext(config, accepted.runId, ctx, null);
  return 0;
}
