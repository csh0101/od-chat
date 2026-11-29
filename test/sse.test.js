import test from "node:test";
import assert from "node:assert/strict";
import { createSseParser } from "../src/sse.js";
import { startFakeDaemon } from "./helpers/fake-daemon.js";
import { runCli } from "./helpers/run-cli.js";

test("SSE parser handles arbitrary UTF-8 chunks, comments, CRLF and multiline data", () => {
  const events = [];
  const parser = createSseParser((event) => events.push(event));
  const input = ": comment\r\nid: 7\r\nevent: custom\r\ndata: {\"text\":\r\ndata: \"你好\"}\r\n\r\nid: 8\ndata: done\n\n";
  const bytes = new TextEncoder().encode(input);
  const decoder = new TextDecoder();
  for (const byte of bytes) parser.push(decoder.decode(Uint8Array.of(byte), { stream: true }));
  parser.push(decoder.decode());
  parser.end();
  assert.deepEqual(events, [
    { id: "7", event: "custom", data: "{\"text\":\n\"你好\"}" },
    { id: "8", event: "message", data: "done" },
  ]);
});

test("watch preserves event IDs and reaches a terminal state", async () => {
  const daemon = await startFakeDaemon();
  try {
    const result = await runCli(["run", "watch", "r1", "--daemon-url", daemon.url, "--json"]);
    assert.equal(result.code, 0, result.stderr);
    const events = result.records.filter((item) => item.type === "run.event");
    assert.deepEqual(events.map((item) => item.id), ["1", "2"]);
    assert.equal(result.records.at(-1).status, "succeeded");
  } finally {
    await daemon.close();
  }
});

test("watch uses initial after query then resumes with Last-Event-ID", async () => {
  let calls = 0;
  const daemon = await startFakeDaemon({
    runStatus: "running",
    events({ req, res, url, state }) {
      calls += 1;
      state.runStatus = "running";
      res.writeHead(200, { "content-type": "text/event-stream" });
      if (calls === 1) {
        assert.equal(url.searchParams.get("after"), "4");
        res.end("id: 5\nevent: status\ndata: {\"status\":\"running\"}\n\n");
      } else {
        assert.equal(req.headers["last-event-id"], "5");
        res.end("id: 6\nevent: end\ndata: {\"status\":\"succeeded\"}\n\n");
      }
      return true;
    },
  });
  try {
    const result = await runCli(["run", "watch", "r1", "--after", "4", "--daemon-url", daemon.url, "--json"]);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(calls, 2);
  } finally {
    await daemon.close();
  }
});
