import { doctorCommand } from "./commands/doctor.js";
import { projectCommand } from "./commands/project.js";
import { conversationCommand } from "./commands/conversation.js";
import { runCommand } from "./commands/run.js";
import { sendCommand } from "./commands/send.js";
import { styleCommand } from "./commands/style.js";
import { emitError } from "./output.js";
import { CliError, ExitCode } from "./errors.js";

const HELP = `od-chat — guarded, agent-friendly CLI for local OpenDesign conversations

Usage:
  od-chat doctor [--json]
  od-chat project list [--json]
  od-chat conversation list --project <id-or-name> [--json]
  od-chat conversation read --project <id> --conversation <id> [--json]
  od-chat conversation new --project <id> [--title <title>] [--mode design|chat|plan]
  od-chat send --project <id> --conversation <id>
    (--message <text> | --message-file <path|->)
    [--agent <id>] [--model <id>] [--design-system <id-or-title>] [--locale <tag>] [--client-request-id <id>]
    [--follow] [--dry-run] [--json]
  od-chat run status <run-id> [--json]
  od-chat run watch <run-id> [--after <event-id>] [--json]
  od-chat run artifacts <run-id> [--json]
  od-chat style list [--json]
  od-chat style get <id-or-title> [--json]
  od-chat style import --dir <path> [--name <name>] [--import-mode normalized|hybrid|verbatim] [--dry-run] [--json]
  od-chat style update <id-or-title> [--title <t>] [--category <c>] [--summary <s>] [--status draft|published] [--body-file <path|->] [--json]

Common options:
  --daemon-url <url>          Loopback OpenDesign Daemon URL
  --workspace <id>            Workspace ID (requires --workspace-member)
  --workspace-member <id>     Workspace member ID
  --json                      Newline-delimited JSON output

Environment:
  OD_DAEMON_URL, OD_WORKSPACE_ID, OD_WORKSPACE_MEMBER_ID
`;

export async function main(argv, options) {
  const context = {
    ...options,
    uuid: options.uuid ?? (() => crypto.randomUUID()),
    json: argv.includes("--json"),
  };
  const [command, ...rest] = argv;
  if (!command || command === "help" || command === "--help" || command === "-h") {
    context.stdout.write(HELP);
    return 0;
  }

  try {
    if (command === "doctor") return await doctorCommand(rest, context);
    if (command === "project") return await projectCommand(rest, context);
    if (command === "conversation") return await conversationCommand(rest, context);
    if (command === "send") return await sendCommand(rest, context);
    if (command === "run" && rest[0] === "start") return await sendCommand(rest.slice(1), context);
    if (command === "run") return await runCommand(rest, context);
    if (command === "style") return await styleCommand(rest, context);
    throw new CliError(`Unknown command: ${command}`, { code: "USAGE", exitCode: ExitCode.USAGE });
  } catch (error) {
    return emitError(context, error);
  }
}
