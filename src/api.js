import { request } from "./http.js";
import { CliError } from "./errors.js";

function object(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new CliError(`Invalid ${label} response from OpenDesign.`, { code: "INVALID_RESPONSE" });
  }
  return value;
}

function arrayField(value, key, label) {
  object(value, label);
  if (!Array.isArray(value[key])) {
    throw new CliError(`Invalid ${label} response: missing ${key} array.`, { code: "INVALID_RESPONSE" });
  }
  return value[key];
}

function id(value, label) {
  object(value, label);
  if (typeof value.id !== "string" || !value.id) {
    throw new CliError(`Invalid ${label} response: missing id.`, { code: "INVALID_RESPONSE" });
  }
  return value;
}

export async function daemonStatus(config, signal) {
  return object(await request(config, "/api/daemon/status", { signal }), "daemon status");
}

export async function listProjects(config, signal) {
  return arrayField(await request(config, "/api/projects", { signal }), "projects", "project list");
}

export async function getProject(config, projectId, signal) {
  const value = await request(config, `/api/projects/${encodeURIComponent(projectId)}`, { signal });
  return id(object(value, "project detail").project, "project detail");
}

export async function listConversations(config, projectId, signal) {
  const value = await request(config, `/api/projects/${encodeURIComponent(projectId)}/conversations`, { signal });
  return arrayField(value, "conversations", "conversation list");
}

export async function readConversation(config, projectId, conversationId, signal) {
  const path = `/api/projects/${encodeURIComponent(projectId)}/conversations/${encodeURIComponent(conversationId)}/messages`;
  return arrayField(await request(config, path, { signal }), "messages", "conversation transcript");
}

export async function createConversation(config, projectId, input, signal) {
  const value = await request(config, `/api/projects/${encodeURIComponent(projectId)}/conversations`, {
    method: "POST",
    body: input,
    signal,
  });
  return id(object(value, "conversation creation").conversation, "conversation creation");
}

export async function startRun(config, input, signal) {
  return request(config, "/api/runs", {
    method: "POST",
    body: input,
    signal,
    timeoutMs: 30_000,
    expectedStatus: 202,
  });
}

export async function runStatus(config, runId, signal) {
  const run = id(await request(config, `/api/runs/${encodeURIComponent(runId)}`, { signal }), "run status");
  if (run.id !== runId) {
    throw new CliError("OpenDesign returned a different run than requested.", { code: "RUN_ID_MISMATCH" });
  }
  if (typeof run.status !== "string" || !run.status) {
    throw new CliError("Invalid run status response: missing status.", { code: "INVALID_RESPONSE" });
  }
  return run;
}

export async function runArtifacts(config, runId, signal) {
  const value = object(await request(config, `/api/runs/${encodeURIComponent(runId)}/result-package`, { signal }), "result package");
  if (!Array.isArray(value.artifacts)) {
    throw new CliError("Invalid result package: missing artifacts array.", { code: "INVALID_RESPONSE" });
  }
  return value;
}

// ─── design systems ("styles") ─────────────────────────────────────

export async function listDesignSystems(config, signal) {
  return arrayField(await request(config, "/api/design-systems", { signal }), "designSystems", "design system list");
}

export async function getDesignSystem(config, designSystemId, signal) {
  const value = object(await request(config, `/api/design-systems/${encodeURIComponent(designSystemId)}`, { signal }), "design system detail");
  return designSystemRecord(value, "design system detail");
}

export async function updateDesignSystem(config, designSystemId, input, signal) {
  const value = object(await request(config, `/api/design-systems/${encodeURIComponent(designSystemId)}`, {
    method: "PATCH",
    body: input,
    signal,
  }), "design system update");
  return designSystemRecord(value, "design system update");
}

// The single-item GET and PATCH wrap the record as `{ designSystem }`; a few
// daemon versions return the record bare. Accept both, but never a missing one.
function designSystemRecord(value, label) {
  return id(object(value.designSystem ?? value, label), label);
}

export async function importLocalDesignSystem(config, input, signal) {
  const value = object(await request(config, "/api/design-systems/import/local", {
    method: "POST",
    body: input,
    signal,
  }), "design system import");
  return designSystemRecord(value, "design system import");
}
