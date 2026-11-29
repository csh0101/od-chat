import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { createSseParser, terminalStatus, watchRun } from "../src/sse.js";
import { startFakeDaemon } from "./helpers/fake-daemon.js";
import { runCli } from "./helpers/run-cli.js";

const exec = promisify(execFile);

test("only the terminal end event completes a watch", () => {
  assert.equal(terminalStatus({ event: "diagnostic", data: "{\"status\":\"succeeded\"}" }), null);
  assert.equal(terminalStatus({ event: "end", data: "{\"status\":\"succeeded\"}" }), "succeeded");
});

test("an incomplete event at EOF is discarded", () => {
  const events = [];
  const parser = createSseParser((event) => events.push(event));
  parser.push("id: 9\nevent: end\ndata: {\"status\":\"succeeded\"}");
  parser.end();
  assert.deepEqual(events, []);
});

test("an established but idle SSE stream falls back to run status", async () => {
  const daemon = await startFakeDaemon({
    events({ res }) {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(": connected\n\n");
      return true;
    },
  });
  try {
    const result = await watchRun({ baseUrl: daemon.url }, "r1", { idleTimeoutMs: 20 });
    assert.equal(result.status, "succeeded");
  } finally {
    await daemon.close();
  }
});

test("an empty event ID clears the reconnect cursor", async () => {
  let calls = 0;
  const daemon = await startFakeDaemon({
    runStatus: "running",
    events({ req, res, state }) {
      calls += 1;
      res.writeHead(200, { "content-type": "text/event-stream" });
      if (calls === 1) {
        res.end("id: 5\nevent: status\ndata: {\"status\":\"running\"}\n\nid:\nevent: status\ndata: {\"status\":\"running\"}\n\n");
      } else {
        assert.equal(req.headers["last-event-id"], undefined);
        state.runStatus = "succeeded";
        res.end("id: 6\nevent: end\ndata: {\"status\":\"succeeded\"}\n\n");
      }
      return true;
    },
  });
  try {
    const result = await watchRun({ baseUrl: daemon.url }, "r1");
    assert.equal(result.status, "succeeded");
    assert.equal(calls, 2);
  } finally {
    await daemon.close();
  }
});

test("run status rejects a mismatched run ID", async () => {
  const daemon = await startFakeDaemon({
    handler({ res, url, json }) {
      if (url.pathname === "/api/runs/r1") {
        json(res, 200, { id: "r2", status: "succeeded" });
        return true;
      }
      return false;
    },
  });
  try {
    const result = await runCli(["run", "status", "r1", "--daemon-url", daemon.url, "--json"]);
    assert.equal(result.code, 4);
    assert.match(result.stderr, /different run/);
  } finally {
    await daemon.close();
  }
});

test("invalid watch and conversation options are usage errors", async () => {
  const daemon = await startFakeDaemon();
  try {
    const watch = await runCli(["run", "watch", "r1", "--after", "nope", "--daemon-url", daemon.url]);
    assert.equal(watch.code, 2);
    const conversation = await runCli(["conversation", "new", "--project", "p1", "--mode", "invalid", "--daemon-url", daemon.url]);
    assert.equal(conversation.code, 2);
  } finally {
    await daemon.close();
  }
});

test("HTTP body connection resets are connection errors", async () => {
  const daemon = await startFakeDaemon({
    handler({ req, res, url }) {
      if (url.pathname === "/api/projects") {
        res.writeHead(200, { "content-type": "application/json" });
        res.write("{\"projects\":[");
        req.socket.destroy();
        return true;
      }
      return false;
    },
  });
  try {
    const result = await runCli(["project", "list", "--daemon-url", daemon.url, "--json"]);
    assert.equal(result.code, 3);
  } finally {
    await daemon.close();
  }
});

test("the packaged bin is directly executable with a portable shebang", async () => {
  const file = new URL("../bin/od-chat.js", import.meta.url);
  const { stdout } = await exec(fileURLToPath(file), ["--help"]);
  assert.match(stdout, /guarded/);
});
