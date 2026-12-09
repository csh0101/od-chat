import http from "node:http";

async function body(req) {
  let text = "";
  for await (const chunk of req) text += chunk;
  return text ? JSON.parse(text) : {};
}

function json(res, status, value) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(value));
}

export async function startFakeDaemon(options = {}) {
  const state = {
    projects: options.projects ?? [
      { id: "p1", name: "Demo", workspaceId: null },
      { id: "p2", name: "Second", workspaceId: null },
    ],
    conversations: options.conversations ?? [
      { id: "c1", projectId: "p1", title: "Design", sessionMode: "design" },
      { id: "c2", projectId: "p2", title: "Other", sessionMode: "design" },
    ],
    requests: [],
    runPosts: [],
    runStatus: options.runStatus ?? "succeeded",
    designSystems: options.designSystems ?? [
      { id: "default", title: "Default", category: "Clean", summary: "Bundled default", source: "built-in" },
      { id: "user:warm-board", title: "Warm Board", category: "Creative & Artistic", summary: "Hand-drawn", source: "user" },
    ],
    importPosts: [],
    patchPosts: [],
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    const request = { method: req.method, path: url.pathname, query: url.searchParams, headers: req.headers };
    state.requests.push(request);

    if (options.requireWorkspace) {
      if (req.headers["x-od-workspace-id"] !== "w1" || req.headers["x-od-workspace-member-id"] !== "m1") {
        return json(res, 403, { error: "workspace required" });
      }
    }
    if (options.handler) {
      const handled = await options.handler({ req, res, url, state, json });
      if (handled) return;
    }

    if (req.method === "GET" && url.pathname === "/api/daemon/status") {
      return json(res, 200, { version: "0.test", status: "running" });
    }
    if (req.method === "GET" && url.pathname === "/api/projects") {
      return json(res, 200, { projects: state.projects });
    }

    const projectMatch = url.pathname.match(/^\/api\/projects\/([^/]+)$/);
    if (req.method === "GET" && projectMatch) {
      const project = state.projects.find((item) => item.id === decodeURIComponent(projectMatch[1]));
      return project ? json(res, 200, { project }) : json(res, 404, { error: "project not found" });
    }

    const conversationsMatch = url.pathname.match(/^\/api\/projects\/([^/]+)\/conversations$/);
    if (conversationsMatch) {
      const projectId = decodeURIComponent(conversationsMatch[1]);
      if (req.method === "GET") {
        return json(res, 200, { conversations: state.conversations.filter((item) => item.projectId === projectId) });
      }
      if (req.method === "POST") {
        const input = await body(req);
        const conversation = {
          id: "c-new",
          projectId,
          title: input.title ?? "Untitled",
          sessionMode: input.sessionMode ?? "design",
        };
        state.conversations.push(conversation);
        return json(res, 200, { conversation });
      }
    }

    const messagesMatch = url.pathname.match(/^\/api\/projects\/([^/]+)\/conversations\/([^/]+)\/messages$/);
    if (req.method === "GET" && messagesMatch) {
      return json(res, 200, { messages: [{ id: "m1", role: "user", content: "Hello" }] });
    }

    if (req.method === "POST" && url.pathname === "/api/runs") {
      const input = await body(req);
      state.runPosts.push({ input, headers: req.headers });
      if (options.dropRun) return req.socket.destroy();
      if (options.runHttpStatus) return json(res, options.runHttpStatus, { error: "scripted failure" });
      if (options.runResponseRaw !== undefined) {
        res.writeHead(202, { "content-type": "application/json" });
        return res.end(options.runResponseRaw);
      }
      return json(res, 202, {
        runId: "r1",
        conversationId: input.conversationId,
        assistantMessageId: "a1",
        clientRequestId: input.clientRequestId,
        reused: false,
        resumed: false,
        ...options.runResponse,
      });
    }

    const statusMatch = url.pathname.match(/^\/api\/runs\/([^/]+)$/);
    if (req.method === "GET" && statusMatch) {
      return json(res, 200, {
        id: statusMatch[1],
        projectId: "p1",
        conversationId: "c1",
        status: state.runStatus,
      });
    }

    const artifactMatch = url.pathname.match(/^\/api\/runs\/([^/]+)\/result-package$/);
    if (req.method === "GET" && artifactMatch) {
      return json(res, 200, {
        run: { id: artifactMatch[1], projectId: "p1", conversationId: "c1" },
        artifacts: [{ file: "index.html", kind: "html", title: "Prototype" }],
      });
    }

    const eventsMatch = url.pathname.match(/^\/api\/runs\/([^/]+)\/events$/);
    if (req.method === "GET" && eventsMatch) {
      if (options.events) return options.events({ req, res, url, state });
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end("id: 1\nevent: status\ndata: {\"status\":\"running\"}\n\nid: 2\nevent: end\ndata: {\"status\":\"succeeded\"}\n\n");
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/design-systems") {
      return json(res, 200, { designSystems: state.designSystems });
    }

    const designSystemMatch = url.pathname.match(/^\/api\/design-systems\/([^/]+)$/);
    if (designSystemMatch) {
      const found = state.designSystems.find((item) => item.id === decodeURIComponent(designSystemMatch[1]));
      if (req.method === "GET") {
        return found
          ? json(res, 200, { designSystem: { ...found, body: found.body ?? `# ${found.title}\n\n## 1. Visual Theme\n\nBody of ${found.id}.` } })
          : json(res, 404, { error: "design system not found" });
      }
      if (req.method === "PATCH") {
        if (!found) return json(res, 404, { error: "design system not found" });
        const input = await body(req);
        state.patchPosts.push({ id: found.id, input });
        for (const key of ["title", "category", "summary", "status", "body"]) {
          if (input[key] !== undefined) found[key] = input[key];
        }
        return json(res, 200, { designSystem: found });
      }
    }

    if (req.method === "POST" && url.pathname === "/api/design-systems/import/local") {
      const input = await body(req);
      state.importPosts.push(input);
      const designSystem = {
        id: `user:${(input.name ?? "imported").toLowerCase().replace(/[^a-z0-9-]+/g, "-")}`,
        title: input.name ?? "Imported",
        category: "Imported",
        summary: `Imported from ${input.baseDir}`,
        source: "user",
      };
      state.designSystems.push(designSystem);
      return json(res, 200, { designSystem, tokenContractRebuild: { id: "t1", status: "queued" } });
    }

    return json(res, 404, { error: "not found" });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  return {
    url: `http://127.0.0.1:${address.port}`,
    state,
    async close() {
      await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    },
  };
}
