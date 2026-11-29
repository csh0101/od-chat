import test from "node:test";
import assert from "node:assert/strict";
import { resolveConfig, workspaceHeaders } from "../src/config.js";

test("daemon URL precedence and normalization", () => {
  const flag = resolveConfig({ "daemon-url": "http://127.0.0.1:9999/" }, { OD_DAEMON_URL: "http://127.0.0.1:8888" });
  assert.equal(flag.baseUrl, "http://127.0.0.1:9999");
  assert.equal(flag.source, "flag");
  const inherited = resolveConfig({}, { OD_DAEMON_URL: "http://localhost:8888" });
  assert.equal(inherited.source, "environment");
  const fallback = resolveConfig({}, {});
  assert.equal(fallback.baseUrl, "http://127.0.0.1:7456");
  assert.equal(fallback.source, "default");
});

test("remote, credentialed and malformed daemon URLs are rejected", () => {
  for (const value of ["https://example.com", "http://127.0.0.1:8000/?x=1", "http://user@127.0.0.1:8000", "not a url"]) {
    assert.throws(() => resolveConfig({ "daemon-url": value }, {}));
  }
});

test("workspace values must be paired", () => {
  assert.throws(() => resolveConfig({ workspace: "w1" }, {}), /provided together/);
  const config = resolveConfig({ workspace: "w1", "workspace-member": "m1" }, {});
  assert.deepEqual(workspaceHeaders(config), {
    "x-od-workspace-id": "w1",
    "x-od-workspace-member-id": "m1",
  });
});
