import { parse } from "../args.js";
import { resolveConfig } from "../config.js";
import { listProjects } from "../api.js";
import { emit } from "../output.js";
import { usageError } from "../errors.js";

export async function projectCommand(args, context) {
  const [subcommand, ...rest] = args;
  if (subcommand !== "list" || rest.includes("help")) {
    throw usageError("Usage: od-chat project list [--json]");
  }
  const { values } = parse(rest);
  const config = resolveConfig(values, context.env);
  const projects = await listProjects(config, context.signal);
  const ctx = { ...context, json: values.json };
  emit(ctx, "project.list", {
    workspaceId: config.workspaceId,
    scope: config.workspaceId ? "workspace" : "unbound",
    projects,
  }, projects.length
    ? projects.map((project) => `${project.id}\t${project.name ?? "Untitled"}`).join("\n")
    : `No projects found in ${config.workspaceId ? "this Workspace" : "the unbound scope"}.`);
  return 0;
}
