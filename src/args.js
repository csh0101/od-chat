import { parseArgs } from "node:util";
import { usageError } from "./errors.js";

export const commonOptions = Object.freeze({
  "daemon-url": { type: "string" },
  workspace: { type: "string" },
  "workspace-member": { type: "string" },
  json: { type: "boolean", default: false },
});

export function parse(args, options = {}) {
  try {
    return parseArgs({
      args,
      options: { ...commonOptions, ...options },
      allowPositionals: true,
      strict: true,
    });
  } catch (error) {
    throw usageError(error instanceof Error ? error.message : String(error));
  }
}

export function required(value, name) {
  if (typeof value !== "string" || !value.trim()) {
    throw usageError(`Missing required --${name}.`);
  }
  return value.trim();
}

export function optionalString(value, name) {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !value.trim()) {
    throw usageError(`--${name} requires a nonempty value.`);
  }
  return value.trim();
}
