import test from "node:test";
import assert from "node:assert/strict";
import { startFakeDaemon } from "./helpers/fake-daemon.js";
import { runCli } from "./helpers/run-cli.js";

async function withDaemon(options, fn) {
  const daemon = await startFakeDaemon(options);
  try {
    await fn(daemon);
  } finally {
    await daemon.close();
  }
}

function send(daemon, extra = []) {
  return ["send", "--project", "p1", "--conversation", "c1", "--message", "Test prompt", "--daemon-url", daemon.url, "--json", ...extra];
}

test("send emits prepared before accepted and forwards the guarded request", async () => {
  await withDaemon({}, async (daemon) => {
    const result = await runCli(send(daemon));
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(result.records.map((item) => item.type), ["send.prepared", "send.accepted"]);
    assert.equal(result.records[0].clientRequestId, "test-request-id");
    assert.equal(result.records[1].runId, "r1");
    assert.equal(daemon.state.runPosts.length, 1);
    assert.equal(daemon.state.runPosts[0].input.conversationId, "c1");
    assert.equal(daemon.state.runPosts[0].headers.origin, undefined);
  });
});

test("dry-run resolves exact full names but never posts", async () => {
  await withDaemon({}, async (daemon) => {
    const result = await runCli([
      "send", "--project", "Demo", "--conversation", "Design", "--message", "Do not send", "--dry-run", "--daemon-url", daemon.url, "--json",
    ]);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.records[0].projectId, "p1");
    assert.equal(result.records[0].conversationId, "c1");
    assert.equal(daemon.state.runPosts.length, 0);
  });
});

test("duplicate names and cross-project conversations refuse before POST", async () => {
  await withDaemon({ projects: [{ id: "p1", name: "Demo" }, { id: "p2", name: "Demo" }] }, async (daemon) => {
    const ambiguous = await runCli(send(daemon).map((item) => item === "p1" ? "Demo" : item));
    assert.equal(ambiguous.code, 4);
    assert.equal(daemon.state.runPosts.length, 0);
  });
  await withDaemon({}, async (daemon) => {
    const result = await runCli(send(daemon).map((item) => item === "c1" ? "c2" : item));
    assert.equal(result.code, 4);
    assert.equal(daemon.state.runPosts.length, 0);
  });
});

test("empty input is a usage error", async () => {
  await withDaemon({}, async (daemon) => {
    const result = await runCli(send(daemon).map((item) => item === "Test prompt" ? "   " : item));
    assert.equal(result.code, 2);
    assert.equal(daemon.state.runPosts.length, 0);
  });
});

test("stdin messages and explicit idempotency keys are supported", async () => {
  await withDaemon({ runResponse: { reused: true } }, async (daemon) => {
    const result = await runCli([
      "send", "--project", "p1", "--conversation", "c1", "--message-file", "-", "--client-request-id", "stable-key", "--daemon-url", daemon.url, "--json",
    ], { stdinText: "From stdin" });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(daemon.state.runPosts[0].input.message, "From stdin");
    assert.equal(daemon.state.runPosts[0].input.clientRequestId, "stable-key");
    assert.equal(result.records[1].reused, true);
  });
});

for (const [name, options, expected] of [
  ["idempotency conflict", { runHttpStatus: 409 }, 6],
  ["connection drop", { dropRun: true }, 5],
  ["malformed accepted response", { runResponseRaw: "not-json" }, 5],
  ["wrong returned conversation", { runResponse: { conversationId: "other" } }, 5],
]) {
  test(`${name} results in exactly one POST`, async () => {
    await withDaemon(options, async (daemon) => {
      const result = await runCli(send(daemon));
      assert.equal(result.code, expected, result.stderr);
      assert.equal(daemon.state.runPosts.length, 1);
      assert.doesNotMatch(result.stderr, /Test prompt/);
    });
  });
}

test("workspace headers are sent on preflight and send", async () => {
  await withDaemon({ requireWorkspace: true }, async (daemon) => {
    const result = await runCli(send(daemon, ["--workspace", "w1", "--workspace-member", "m1"]));
    assert.equal(result.code, 0, result.stderr);
    for (const request of daemon.state.requests) {
      assert.equal(request.headers["x-od-workspace-id"], "w1");
      assert.equal(request.headers["x-od-workspace-member-id"], "m1");
    }
  });
});

test("send forwards --design-system by exact id or unique title and --locale", async () => {
  await withDaemon({}, async (daemon) => {
    const byTitle = await runCli(send(daemon, ["--design-system", "Warm Board", "--locale", "zh-CN"]));
    assert.equal(byTitle.code, 0, byTitle.stderr);
    assert.equal(byTitle.records[0].designSystemId, "user:warm-board");
    assert.equal(byTitle.records[0].designSystemTitle, "Warm Board");
    assert.equal(byTitle.records[0].locale, "zh-CN");
    assert.equal(daemon.state.runPosts[0].input.designSystemId, "user:warm-board");
    assert.equal(daemon.state.runPosts[0].input.locale, "zh-CN");

    const byId = await runCli(send(daemon, ["--design-system", "default"]));
    assert.equal(byId.code, 0, byId.stderr);
    assert.equal(daemon.state.runPosts[1].input.designSystemId, "default");
    assert.equal("locale" in daemon.state.runPosts[1].input, false, "locale is omitted when not given");

    const unknown = await runCli(send(daemon, ["--design-system", "nope"]));
    assert.equal(unknown.code, 4);
    assert.equal(unknown.records.at(-1).code, "TARGET_NOT_FOUND");
    assert.equal(daemon.state.runPosts.length, 2, "an unknown design system never reaches the run POST");
  });
});

test("send without --design-system leaves the run on the project default", async () => {
  await withDaemon({}, async (daemon) => {
    const result = await runCli(send(daemon));
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.records[0].designSystemId, null);
    assert.equal("designSystemId" in daemon.state.runPosts[0].input, false);
  });
});
