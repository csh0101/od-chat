import { Readable } from "node:stream";
import { main } from "../../src/cli.js";

export async function runCli(argv, options = {}) {
  let stdout = "";
  let stderr = "";
  const capture = (target) => (chunk) => {
    target === "stdout" ? stdout += chunk : stderr += chunk;
    return true;
  };
  const code = await main(argv, {
    env: options.env ?? {},
    cwd: options.cwd ?? process.cwd(),
    stdin: Readable.from(options.stdinText ? [options.stdinText] : []),
    stdout: { write: capture("stdout") },
    stderr: { write: capture("stderr") },
    signal: options.signal,
    uuid: () => options.uuid ?? "test-request-id",
  });
  return {
    code,
    stdout,
    stderr,
    records: [...stdout.split("\n").filter(Boolean), ...stderr.split("\n").filter(Boolean)]
      .map((line) => {
        try { return JSON.parse(line); } catch { return null; }
      })
      .filter(Boolean),
  };
}
