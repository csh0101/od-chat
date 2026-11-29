import { parse, required, optionalString } from "../args.js";
import { resolveConfig } from "../config.js";
import { createConversation, listConversations, readConversation } from "../api.js";
import { resolveProject, resolveTarget } from "../resolve.js";
import { emit } from "../output.js";
import { usageError } from "../errors.js";

export async function conversationCommand(args, context) {
  const [subcommand, ...rest] = args;
  const { values, positionals } = parse(rest, {
    project: { type: "string" },
    conversation: { type: "string" },
    title: { type: "string" },
    mode: { type: "string" },
  });
  if (positionals.length) throw usageError(`Unexpected argument: ${positionals[0]}`);
  const projectSelector = required(values.project, "project");
  const config = resolveConfig(values, context.env);
  const ctx = { ...context, json: values.json };

  if (subcommand === "list") {
    const project = await resolveProject(config, projectSelector, context.signal);
    const conversations = await listConversations(config, project.id, context.signal);
    emit(ctx, "conversation.list", { project, conversations }, conversations.length
      ? conversations.map((item) => `${item.id}\t${item.title ?? "Untitled"}\t${item.sessionMode ?? "design"}`).join("\n")
      : `No conversations in ${project.name ?? project.id}.`);
    return 0;
  }

  if (subcommand === "read") {
    const target = await resolveTarget(config, projectSelector, required(values.conversation, "conversation"), context.signal);
    const messages = await readConversation(config, target.project.id, target.conversation.id, context.signal);
    emit(ctx, "conversation.read", { ...target, messages }, messages.map((message) => `${message.role}\t${message.content ?? ""}`).join("\n"));
    return 0;
  }

  if (subcommand === "new") {
    const project = await resolveProject(config, projectSelector, context.signal);
    const mode = values.mode ?? "design";
    if (!["design", "chat", "plan"].includes(mode)) throw usageError("--mode must be design, chat, or plan.");
    const conversation = await createConversation(config, project.id, {
      title: optionalString(values.title, "title"),
      sessionMode: mode,
    }, context.signal);
    emit(ctx, "conversation.new", { project, conversation }, `${conversation.id}\t${conversation.title ?? "Untitled"}`);
    return 0;
  }

  throw usageError("Usage: od-chat conversation <list|read|new> --project <id> [options]");
}
