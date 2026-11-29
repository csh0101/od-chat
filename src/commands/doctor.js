import { parse } from "../args.js";
import { resolveConfig } from "../config.js";
import { daemonStatus } from "../api.js";
import { emit } from "../output.js";

export async function doctorCommand(args, context) {
  const { values } = parse(args);
  const config = resolveConfig(values, context.env);
  const ctx = { ...context, json: values.json };
  const status = await daemonStatus(config, context.signal);
  emit(ctx, "doctor.ok", {
    daemon: config.baseUrl,
    source: config.source,
    workspaceId: config.workspaceId,
    workspaceMemberId: config.workspaceMemberId,
    status,
  }, `OpenDesign is reachable at ${config.baseUrl} (${config.source}).\nWorkspace: ${config.workspaceId ?? "unbound"}\nStatus: ${status.version ?? "available"}`);
  return 0;
}
