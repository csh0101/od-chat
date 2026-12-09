import { readdir, readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { parse, required, optionalString } from "../args.js";
import { resolveConfig } from "../config.js";
import { importLocalDesignSystem, listDesignSystems, updateDesignSystem } from "../api.js";
import { resolveDesignSystem } from "../resolve.js";
import { emit } from "../output.js";
import { usageError } from "../errors.js";

const IMPORT_MODES = ["normalized", "hybrid", "verbatim"];
const STATUSES = ["draft", "published"];
const USAGE = [
  "Usage: od-chat style list [--json]",
  "  od-chat style get <id-or-title> [--json]",
  "  od-chat style import --dir <path> [--name <name>] [--import-mode normalized|hybrid|verbatim] [--dry-run] [--json]",
  "  od-chat style update <id-or-title> [--title <t>] [--category <c>] [--summary <s>] [--status draft|published] [--body-file <path|->] [--json]",
].join("\n");

// The daemon runs on this machine, so the folder is checked here before the
// POST: a missing folder or one without a package would otherwise only fail
// inside OpenDesign, after it has already reserved a catalog slot.
async function packageDir(values, ctx) {
  const dir = required(values.dir, "dir");
  const baseDir = resolve(ctx.cwd, dir);
  let info;
  try {
    info = await stat(baseDir);
  } catch (error) {
    throw usageError(`--dir does not exist: ${baseDir} (${error.code ?? error.message})`);
  }
  if (!info.isDirectory()) throw usageError(`--dir is not a directory: ${baseDir}`);
  let entries;
  try {
    entries = new Set(await readdir(baseDir));
  } catch (error) {
    throw usageError(`--dir cannot be read: ${baseDir} (${error.code ?? error.message})`);
  }
  if (!entries.has("DESIGN.md") && !entries.has("manifest.json")) {
    throw usageError(`--dir must contain DESIGN.md (or manifest.json): ${baseDir}`);
  }
  return baseDir;
}

async function bodyFile(values, ctx) {
  const file = required(values["body-file"], "body-file");
  if (file === "-") {
    let text = "";
    for await (const chunk of ctx.stdin) text += chunk;
    return text;
  }
  let text;
  try {
    text = await readFile(resolve(ctx.cwd, file), "utf8");
  } catch (error) {
    throw usageError(`--body-file cannot be read: ${resolve(ctx.cwd, file)} (${error.code ?? error.message})`);
  }
  return text;
}

function summaryLine(item) {
  return [item.id, item.title ?? "Untitled", item.source ?? "", item.category ?? ""].join("\t");
}

export async function styleCommand(args, context) {
  const [subcommand, ...rest] = args;
  if (!["list", "get", "import", "update"].includes(subcommand) || rest.includes("help")) {
    throw usageError(USAGE);
  }

  const { values, positionals } = parse(rest, {
    dir: { type: "string" },
    name: { type: "string" },
    "import-mode": { type: "string" },
    "dry-run": { type: "boolean", default: false },
    title: { type: "string" },
    category: { type: "string" },
    summary: { type: "string" },
    status: { type: "string" },
    "body-file": { type: "string" },
  });
  if (subcommand !== "get" && subcommand !== "update" && positionals.length) {
    throw usageError(`Unexpected argument: ${positionals[0]}`);
  }
  const config = resolveConfig(values, context.env);
  const ctx = { ...context, json: values.json };

  if (subcommand === "list") {
    const designSystems = await listDesignSystems(config, context.signal);
    emit(ctx, "style.list", { designSystems }, designSystems.length
      ? designSystems.map(summaryLine).join("\n")
      : "No design systems found.");
    return 0;
  }

  if (subcommand === "get") {
    if (positionals.length !== 1) throw usageError(USAGE);
    const designSystem = await resolveDesignSystem(config, positionals[0], context.signal);
    const body = typeof designSystem.body === "string" ? designSystem.body : "";
    emit(ctx, "style.get", { designSystem }, `${summaryLine(designSystem)}\n\n${body}`.trimEnd());
    return 0;
  }

  if (subcommand === "import") {
    const baseDir = await packageDir(values, context);
    const importMode = values["import-mode"] ?? "hybrid";
    if (!IMPORT_MODES.includes(importMode)) {
      throw usageError(`--import-mode must be one of ${IMPORT_MODES.join(", ")}.`);
    }
    const name = optionalString(values.name, "name");
    const input = { baseDir, ...(name !== undefined ? { name } : {}), importMode };
    emit(ctx, "style.import.prepared", input);
    if (values["dry-run"]) {
      if (!ctx.json) {
        ctx.stdout.write(`Dry run: would import ${baseDir}${name !== undefined ? ` as “${name}”` : ""}; nothing was sent.\n`);
      }
      return 0;
    }
    const designSystem = await importLocalDesignSystem(config, input, context.signal);
    emit(ctx, "style.imported", { designSystem }, summaryLine(designSystem));
    if (!ctx.json) {
      // The importer derives the id from the ASCII part of --name and writes
      // an extraction report as DESIGN.md; both surprises are worth saying out loud.
      ctx.stdout.write(
        `Imported as draft. The importer regenerates DESIGN.md from tokens and components; `
        + `restore your prose with: od-chat style update ${designSystem.id} --body-file DESIGN.md --title <name> --status published\n`,
      );
    }
    return 0;
  }

  // update
  if (positionals.length !== 1) throw usageError(USAGE);
  const status = optionalString(values.status, "status");
  if (status !== undefined && !STATUSES.includes(status)) {
    throw usageError(`--status must be one of ${STATUSES.join(", ")}.`);
  }
  const fields = {
    title: optionalString(values.title, "title"),
    category: optionalString(values.category, "category"),
    summary: optionalString(values.summary, "summary"),
    status,
  };
  const hasBody = values["body-file"] !== undefined;
  if (!hasBody && Object.values(fields).every((value) => value === undefined)) {
    throw usageError("Provide at least one of --title, --category, --summary, --status, --body-file.");
  }
  const designSystem = await resolveDesignSystem(config, positionals[0], context.signal);
  const input = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) input[key] = value;
  }
  const body = hasBody ? await bodyFile(values, context) : undefined;
  if (body !== undefined) input.body = body;
  emit(ctx, "style.update.prepared", {
    id: designSystem.id,
    fields: Object.keys(input),
    ...(body !== undefined ? { bodyBytes: Buffer.byteLength(body, "utf8") } : {}),
  });
  const updated = await updateDesignSystem(config, designSystem.id, input, context.signal);
  emit(ctx, "style.updated", { designSystem: updated }, summaryLine(updated));
  return 0;
}
