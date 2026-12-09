import { CliError } from "./errors.js";
import { getDesignSystem, getProject, listConversations, listDesignSystems, listProjects } from "./api.js";

function exact(items, selector, label, nameKey) {
  const byId = items.filter((item) => item.id === selector);
  if (byId.length === 1) return byId[0];
  const byName = items.filter((item) => item[nameKey] === selector);
  if (byName.length === 1) return byName[0];
  const candidates = byName.length ? byName : [];
  throw new CliError(candidates.length
    ? `Multiple ${label}s named “${selector}”; use an exact ID.`
    : `No ${label} found with exact ID or ${nameKey} “${selector}".`, {
    code: candidates.length ? "AMBIGUOUS_TARGET" : "TARGET_NOT_FOUND",
    details: { candidates: candidates.map((item) => item.id) },
  });
}

export async function resolveProject(config, selector, signal) {
  try {
    const project = await getProject(config, selector, signal);
    if (project.id !== selector) {
      throw new CliError("OpenDesign returned a different project than requested.", { code: "PROJECT_ID_MISMATCH" });
    }
    return project;
  } catch (error) {
    if (error?.status !== 404) throw error;
  }
  const project = exact(await listProjects(config, signal), selector, "project", "name");
  const verified = await getProject(config, project.id, signal);
  if (verified.id !== project.id) {
    throw new CliError("Project identity changed during preflight.", { code: "PROJECT_ID_MISMATCH" });
  }
  return verified;
}

export async function resolveConversation(config, project, selector, signal) {
  const conversations = await listConversations(config, project.id, signal);
  const conversation = exact(conversations, selector, "conversation", "title");
  if (conversation.projectId !== project.id) {
    throw new CliError("The selected conversation does not belong to the selected project.", {
      code: "CONVERSATION_OWNERSHIP",
    });
  }
  return conversation;
}

export async function resolveTarget(config, projectSelector, conversationSelector, signal) {
  const project = await resolveProject(config, projectSelector, signal);
  const conversation = await resolveConversation(config, project, conversationSelector, signal);
  return { project, conversation };
}

export async function resolveDesignSystem(config, selector, signal) {
  try {
    const designSystem = await getDesignSystem(config, selector, signal);
    if (designSystem.id !== selector) {
      throw new CliError("OpenDesign returned a different design system than requested.", { code: "DESIGN_SYSTEM_ID_MISMATCH" });
    }
    return designSystem;
  } catch (error) {
    if (error?.status !== 404) throw error;
  }
  const match = exact(await listDesignSystems(config, signal), selector, "design system", "title");
  const verified = await getDesignSystem(config, match.id, signal);
  if (verified.id !== match.id) {
    throw new CliError("Design system identity changed during preflight.", { code: "DESIGN_SYSTEM_ID_MISMATCH" });
  }
  return verified;
}
