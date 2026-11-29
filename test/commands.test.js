import test from "node:test";
import assert from "node:assert/strict";
import { startFakeDaemon } from "./helpers/fake-daemon.js";
import { runCli } from "./helpers/run-cli.js";

test("doctor and project list are read-only and machine-readable", async () => {
  const daemon = await startFakeDaemon();
  try {
    const doctor = await runCli(["doctor", "--daemon-url", daemon.url, "--json"]);
    assert.equal(doctor.code, 0, doctor.stderr);
    assert.equal(doctor.records[0].type, "doctor.ok");
    const projects = await runCli(["project", "list", "--daemon-url", daemon.url, "--json"]);
    assert.equal(projects.code, 0, projects.stderr);
    assert.equal(projects.records[0].scope, "unbound");
    assert.equal(projects.records[0].projects.length, 2);
    assert.equal(daemon.state.runPosts.length, 0);
  } finally {
    await daemon.close();
  }
});

test("conversation list, read and new use project-scoped routes", async () => {
  const daemon = await startFakeDaemon();
  try {
    const list = await runCli(["conversation", "list", "--project", "p1", "--daemon-url", daemon.url, "--json"]);
    assert.equal(list.records[0].conversations[0].id, "c1");
    const read = await runCli(["conversation", "read", "--project", "p1", "--conversation", "c1", "--daemon-url", daemon.url, "--json"]);
    assert.equal(read.records[0].messages[0].content, "Hello");
    const created = await runCli(["conversation", "new", "--project", "p1", "--title", "New thread", "--mode", "chat", "--daemon-url", daemon.url, "--json"]);
    assert.equal(created.records[0].conversation.id, "c-new");
    assert.equal(created.records[0].conversation.sessionMode, "chat");
  } finally {
    await daemon.close();
  }
});

test("run status and artifacts expose identity and metadata", async () => {
  const daemon = await startFakeDaemon();
  try {
    const status = await runCli(["run", "status", "r1", "--daemon-url", daemon.url, "--json"]);
    assert.equal(status.records[0].run.conversationId, "c1");
    const artifacts = await runCli(["run", "artifacts", "r1", "--daemon-url", daemon.url, "--json"]);
    assert.equal(artifacts.records[0].artifacts[0].file, "index.html");
  } finally {
    await daemon.close();
  }
});

test("help and unknown commands are safe", async () => {
  const help = await runCli(["--help"]);
  assert.equal(help.code, 0);
  assert.match(help.stdout, /guarded/);
  const unknown = await runCli(["unknown"]);
  assert.equal(unknown.code, 2);
});
