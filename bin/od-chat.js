#!/usr/bin/env node
import { main } from "../src/cli.js";

const controller = new AbortController();
process.on("SIGINT", () => controller.abort(new Error("Interrupted")));

const exitCode = await main(process.argv.slice(2), {
  env: process.env,
  cwd: process.cwd(),
  stdin: process.stdin,
  stdout: process.stdout,
  stderr: process.stderr,
  signal: controller.signal,
});
process.exitCode = exitCode;
