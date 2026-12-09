import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startFakeDaemon } from "./helpers/fake-daemon.js";
import { runCli } from "./helpers/run-cli.js";

async function withPackageDir(t, files = { "DESIGN.md": "# Warm Board\n\n## 1. Visual Theme\n" }) {
  const root = await mkdtemp(join(tmpdir(), "od-chat-style-"));
  const dir = join(root, "warm-board");
  await mkdir(dir);
  for (const [name, content] of Object.entries(files)) await writeFile(join(dir, name), content);
  t.after(() => rm(root, { recursive: true, force: true }));
  return { root, dir };
}

test("style list is read-only and machine-readable", async (t) => {
  const daemon = await startFakeDaemon();
  t.after(() => daemon.close());
  const json = await runCli(["style", "list", "--daemon-url", daemon.url, "--json"]);
  assert.equal(json.code, 0, json.stderr);
  assert.equal(json.records[0].type, "style.list");
  assert.equal(json.records[0].designSystems.length, 2);
  assert.equal(json.records[0].designSystems[1].title, "Warm Board");
  const human = await runCli(["style", "list", "--daemon-url", daemon.url]);
  assert.equal(human.code, 0, human.stderr);
  assert.match(human.stdout, /^default\tDefault\tbuilt-in\tClean$/m);
  assert.equal(daemon.state.importPosts.length, 0);
});

test("style get resolves exact id or unique title and returns the DESIGN.md body", async (t) => {
  const daemon = await startFakeDaemon();
  t.after(() => daemon.close());
  const byId = await runCli(["style", "get", "user:warm-board", "--daemon-url", daemon.url, "--json"]);
  assert.equal(byId.code, 0, byId.stderr);
  assert.equal(byId.records[0].designSystem.id, "user:warm-board");
  assert.match(byId.records[0].designSystem.body, /Visual Theme/);
  const byTitle = await runCli(["style", "get", "Warm Board", "--daemon-url", daemon.url, "--json"]);
  assert.equal(byTitle.code, 0, byTitle.stderr);
  assert.equal(byTitle.records[0].designSystem.id, "user:warm-board");
  const human = await runCli(["style", "get", "default", "--daemon-url", daemon.url]);
  assert.equal(human.code, 0, human.stderr);
  assert.match(human.stdout, /^default\tDefault/m);
  assert.match(human.stdout, /Body of default\./);
});

test("style get refuses ambiguous titles, unknown targets and missing selectors", async (t) => {
  const daemon = await startFakeDaemon({
    designSystems: [
      { id: "a", title: "Same", category: "x", summary: "", source: "user" },
      { id: "b", title: "Same", category: "x", summary: "", source: "user" },
    ],
  });
  t.after(() => daemon.close());
  const ambiguous = await runCli(["style", "get", "Same", "--daemon-url", daemon.url, "--json"]);
  assert.equal(ambiguous.code, 4);
  assert.equal(ambiguous.records[0].code, "AMBIGUOUS_TARGET");
  const missing = await runCli(["style", "get", "nope", "--daemon-url", daemon.url, "--json"]);
  assert.equal(missing.code, 4);
  assert.equal(missing.records[0].code, "TARGET_NOT_FOUND");
  const bare = await runCli(["style", "get", "--daemon-url", daemon.url]);
  assert.equal(bare.code, 2);
});

test("style import --dry-run validates the folder and sends nothing", async (t) => {
  const daemon = await startFakeDaemon();
  t.after(() => daemon.close());
  const { root, dir } = await withPackageDir(t);
  const dry = await runCli(["style", "import", "--dir", "warm-board", "--name", "Warm Board", "--dry-run", "--daemon-url", daemon.url, "--json"], { cwd: root });
  assert.equal(dry.code, 0, dry.stderr);
  assert.equal(dry.records[0].type, "style.import.prepared");
  assert.equal(dry.records[0].baseDir, dir);
  assert.equal(dry.records[0].name, "Warm Board");
  assert.equal(dry.records[0].importMode, "hybrid");
  assert.equal(daemon.state.importPosts.length, 0);
  const human = await runCli(["style", "import", "--dir", dir, "--dry-run", "--daemon-url", daemon.url], { cwd: root });
  assert.equal(human.code, 0, human.stderr);
  assert.match(human.stdout, /Dry run: would import .*warm-board; nothing was sent\./);
});

test("style import rejects bad folders and modes before touching the daemon", async (t) => {
  const daemon = await startFakeDaemon();
  t.after(() => daemon.close());
  const { root, dir } = await withPackageDir(t);
  const noDir = await runCli(["style", "import", "--daemon-url", daemon.url, "--json"], { cwd: root });
  assert.equal(noDir.code, 2);
  assert.match(noDir.stderr, /Missing required --dir/);
  const absent = await runCli(["style", "import", "--dir", "nope", "--daemon-url", daemon.url, "--json"], { cwd: root });
  assert.equal(absent.code, 2);
  assert.match(absent.stderr, /does not exist/);
  const empty = join(root, "empty");
  await mkdir(empty);
  const noPackage = await runCli(["style", "import", "--dir", empty, "--daemon-url", daemon.url, "--json"], { cwd: root });
  assert.equal(noPackage.code, 2);
  assert.match(noPackage.stderr, /must contain DESIGN\.md/);
  const badMode = await runCli(["style", "import", "--dir", dir, "--import-mode", "loose", "--daemon-url", daemon.url, "--json"], { cwd: root });
  assert.equal(badMode.code, 2);
  assert.match(badMode.stderr, /--import-mode must be one of/);
  assert.equal(daemon.state.importPosts.length, 0);
});

test("style import posts the package folder and reports the registered system", async (t) => {
  const daemon = await startFakeDaemon({ requireWorkspace: true });
  t.after(() => daemon.close());
  const { dir } = await withPackageDir(t, { "manifest.json": "{\"id\":\"warm-board\"}" });
  const result = await runCli([
    "style", "import", "--dir", dir, "--name", "Warm Board", "--import-mode", "normalized",
    "--workspace", "w1", "--workspace-member", "m1", "--daemon-url", daemon.url, "--json",
  ]);
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(result.records.map((record) => record.type), ["style.import.prepared", "style.imported"]);
  assert.equal(result.records[1].designSystem.id, "user:warm-board");
  assert.equal(result.records[1].designSystem.source, "user");
  assert.equal(daemon.state.importPosts.length, 1);
  assert.deepEqual(daemon.state.importPosts[0], { baseDir: dir, name: "Warm Board", importMode: "normalized" });
  const listed = await runCli(["style", "list", "--workspace", "w1", "--workspace-member", "m1", "--daemon-url", daemon.url, "--json"]);
  assert.equal(listed.records[0].designSystems.length, 3);
});

test("style import without a required workspace is rejected by the daemon and not retried", async (t) => {
  const daemon = await startFakeDaemon({ requireWorkspace: true });
  t.after(() => daemon.close());
  const { dir } = await withPackageDir(t);
  const result = await runCli(["style", "import", "--dir", dir, "--daemon-url", daemon.url, "--json"]);
  assert.equal(result.code, 4);
  assert.equal(result.records.at(-1).code, "HTTP_ERROR");
  assert.equal(daemon.state.importPosts.length, 0);
});

test("style update patches only the given fields and restores a DESIGN.md body", async (t) => {
  const daemon = await startFakeDaemon();
  t.after(() => daemon.close());
  const { dir } = await withPackageDir(t, { "DESIGN.md": "# Warm Board\n\n## 1. Visual Theme\n\nMine." });
  const result = await runCli([
    "style", "update", "Warm Board",
    "--title", "暖白板手绘", "--category", "Creative & Artistic", "--summary", "手绘白板", "--status", "published",
    "--body-file", join(dir, "DESIGN.md"),
    "--daemon-url", daemon.url, "--json",
  ]);
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(result.records.map((record) => record.type), ["style.update.prepared", "style.updated"]);
  assert.equal(result.records[0].id, "user:warm-board");
  assert.deepEqual(result.records[0].fields, ["title", "category", "summary", "status", "body"]);
  assert.equal(result.records[0].bodyBytes, Buffer.byteLength("# Warm Board\n\n## 1. Visual Theme\n\nMine.", "utf8"));
  const updated = result.records[1].designSystem;
  assert.equal(updated.id, "user:warm-board");
  assert.equal(updated.title, "暖白板手绘");
  assert.equal(updated.status, "published");
  assert.match(updated.body, /Mine\./);
  assert.equal(daemon.state.patchPosts.length, 1);
  assert.equal(daemon.state.patchPosts[0].id, "user:warm-board");
  const stored = daemon.state.designSystems.find((item) => item.id === "user:warm-board");
  assert.equal(stored.category, "Creative & Artistic");
  assert.equal(stored.source, "user", "untouched fields survive the patch");
});

test("style update reads the body from stdin with --body-file - and refuses empty or bad input", async (t) => {
  const daemon = await startFakeDaemon();
  t.after(() => daemon.close());
  const viaStdin = await runCli(["style", "update", "default", "--body-file", "-", "--daemon-url", daemon.url, "--json"], { stdinText: "# From stdin\n" });
  assert.equal(viaStdin.code, 0, viaStdin.stderr);
  assert.match(viaStdin.records[1].designSystem.body, /From stdin/);
  const bare = await runCli(["style", "update", "default", "--daemon-url", daemon.url, "--json"]);
  assert.equal(bare.code, 2);
  assert.match(bare.stderr, /at least one of/);
  const badStatus = await runCli(["style", "update", "default", "--status", "live", "--daemon-url", daemon.url, "--json"]);
  assert.equal(badStatus.code, 2);
  const missingFile = await runCli(["style", "update", "default", "--body-file", "nope.md", "--daemon-url", daemon.url, "--json"]);
  assert.equal(missingFile.code, 2);
  assert.match(missingFile.stderr, /--body-file cannot be read/);
  assert.equal(daemon.state.patchPosts.length, 1, "failed validations never reach the daemon");
});
