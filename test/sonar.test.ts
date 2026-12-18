import assert from "node:assert/strict";
import { test } from "node:test";
import { SonarCloudClient } from "../src/tools/sonar.ts";

interface RecordedCall {
  readonly url: string;
  readonly path: string;
  readonly authorization: string | undefined;
}

interface CannedResponse {
  readonly status?: number;
  readonly body: unknown;
}

function fakeResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body
  } as unknown as Response;
}

/** Replace globalThis.fetch with a stub that records calls and answers from a table keyed by URL path. */
function stubFetch(t: { after(fn: () => void): void }, table: Record<string, CannedResponse>): { calls: RecordedCall[] } {
  const real = globalThis.fetch;
  const calls: RecordedCall[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: { headers?: Record<string, string> }) => {
    const url = String(input);
    const parsed = new URL(url);
    calls.push({ url, path: parsed.pathname, authorization: init?.headers?.["authorization"] });
    const canned = table[parsed.pathname];
    if (!canned) throw new Error(`unexpected fetch to ${parsed.pathname}`);
    return fakeResponse(canned.body, canned.status ?? 200);
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = real;
  });
  return { calls };
}

const BASE = "https://sonar.example.com";
const PROJECT = "my:project";

const emptyGate = { projectStatus: { status: "OK", conditions: [] } };
const emptyIssues = { issues: [] };
const emptyHotspots = { hotspots: [] };
const emptyTree = { components: [] };

function client(sourceDirs?: readonly string[]): SonarCloudClient {
  return new SonarCloudClient({ baseUrl: BASE, projectKey: PROJECT, token: "tok", sourceDirs });
}

test("openItems maps issues to rule:file keys, hotspots to severities, and dedupes", async (t) => {
  const { calls } = stubFetch(t, {
    "/api/issues/search": {
      body: {
        issues: [
          { rule: "javascript:S1764", severity: "MAJOR", component: `${PROJECT}:src/a.js`, line: 3, message: "fix me", type: "BUG" },
          { rule: "javascript:S1764", severity: "MAJOR", component: `${PROJECT}:src/a.js`, line: 9, message: "again", type: "BUG" },
          { rule: "javascript:S1234", severity: "MINOR", component: `${PROJECT}:src/b.js`, line: 1, message: "other file", type: "CODE_SMELL" }
        ]
      }
    },
    "/api/hotspots/search": {
      body: {
        hotspots: [
          { ruleKey: "javascript:S2076", component: `${PROJECT}:src/c.js`, line: 2, message: "injection", vulnerabilityProbability: "HIGH" },
          { ruleKey: "javascript:S2068", component: `${PROJECT}:src/d.js`, line: 4, message: "hardcoded", vulnerabilityProbability: "LOW" }
        ]
      }
    },
    "/api/qualitygates/project_status": { body: emptyGate }
  });

  const items = await client().openItems();

  // The file is the component key without the "<projectKey>:" prefix.
  assert.deepEqual(items.map((one) => one.key), ["javascript:S1764:src/a.js", "javascript:S1234:src/b.js", "javascript:S2076:src/c.js", "javascript:S2068:src/d.js"]);
  const first = items.find((one) => one.key === "javascript:S1764:src/a.js");
  assert.equal(first?.file, "src/a.js");
  assert.equal(first?.source, "sonar-issue");
  // HIGH-probability hotspot -> CRITICAL, LOW -> MAJOR.
  assert.equal(items.find((one) => one.key === "javascript:S2076:src/c.js")?.severity, "CRITICAL");
  assert.equal(items.find((one) => one.key === "javascript:S2068:src/d.js")?.severity, "MAJOR");
  // Two issues of the same rule in the same file dedupe into one item.
  assert.equal(items.filter((one) => one.key === "javascript:S1764:src/a.js").length, 1);
  assert.ok(calls.every((call) => call.path.startsWith("/api/")));
});

test("coverage items appear only when the gate's new_coverage condition is ERROR", async (t) => {
  const tree = {
    components: [
      { key: `${PROJECT}:lib/a.js`, path: "lib/a.js", measures: [{ metric: "new_uncovered_lines", period: { value: "5" } }] },
      { key: `${PROJECT}:tests/x.js`, path: "tests/x.js", measures: [{ metric: "new_uncovered_lines", period: { value: "7" } }] },
      { key: `${PROJECT}:lib/b.js`, path: "lib/b.js", measures: [{ metric: "new_uncovered_lines", period: { value: "0" } }] }
    ]
  };
  const failingGate = { projectStatus: { status: "ERROR", conditions: [{ metricKey: "new_coverage", status: "ERROR", actualValue: "40.0", errorThreshold: "80.0" }] } };

  const { calls } = stubFetch(t, {
    "/api/issues/search": { body: emptyIssues },
    "/api/hotspots/search": { body: emptyHotspots },
    "/api/qualitygates/project_status": { body: failingGate },
    "/api/measures/component_tree": { body: tree }
  });

  const items = await client(["lib/"]).openItems();
  const coverage = items.filter((one) => one.source === "coverage");
  // Every file under a configured sourceDir with new_uncovered_lines > 0 becomes a coverage item.
  assert.deepEqual(coverage.map((one) => one.key), ["coverage:lib/a.js"]);
  // A file outside sourceDirs does not.
  assert.ok(!coverage.some((one) => one.file === "tests/x.js"));
  // A file with no uncovered new lines does not.
  assert.ok(!coverage.some((one) => one.file === "lib/b.js"));
  assert.ok(calls.some((call) => call.path === "/api/measures/component_tree"));

  // When the condition is OK, no coverage item is added and the tree is not even fetched.
  const okCalls: RecordedCall[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const parsed = new URL(String(input));
    okCalls.push({ url: String(input), path: parsed.pathname, authorization: undefined });
    const body = parsed.pathname === "/api/qualitygates/project_status" ? emptyGate : parsed.pathname === "/api/issues/search" ? emptyIssues : emptyHotspots;
    return fakeResponse(body);
  }) as typeof fetch;
  try {
    const okItems = await client(["lib/"]).openItems();
    assert.deepEqual(okItems.filter((one) => one.source === "coverage"), []);
    assert.ok(!okCalls.some((call) => call.path === "/api/measures/component_tree"));
  } finally {
    globalThis.fetch = real;
  }
});

test("gate() maps metricKey / actualValue / errorThreshold to metric / actual / threshold", async (t) => {
  stubFetch(t, {
    "/api/qualitygates/project_status": {
      body: {
        projectStatus: {
          status: "ERROR",
          conditions: [
            { metricKey: "new_coverage", status: "ERROR", actualValue: "40.0", errorThreshold: "80.0" },
            { metricKey: "duplicated_lines_density", status: "OK", actualValue: "1.2", errorThreshold: "3.0" }
          ]
        }
      }
    }
  });

  const result = await client().gate();
  assert.equal(result.status, "ERROR");
  assert.deepEqual(result.conditions, [
    { metric: "new_coverage", status: "ERROR", actual: "40.0", threshold: "80.0" },
    { metric: "duplicated_lines_density", status: "OK", actual: "1.2", threshold: "3.0" }
  ]);
});

test("latestAnalysedRevision returns the first analysis revision, or undefined when there are none", async (t) => {
  stubFetch(t, {
    "/api/project_analyses/search": { body: { analyses: [{ date: "2025-01-01T00:00:00+0000", revision: "abc123" }, { date: "2024-12-31T00:00:00+0000", revision: "def456" }] } }
  });
  assert.equal(await client().latestAnalysedRevision(), "abc123");

  const real = globalThis.fetch;
  globalThis.fetch = (async () => fakeResponse({ analyses: [] })) as typeof fetch;
  try {
    assert.equal(await client().latestAnalysedRevision(), undefined);
  } finally {
    globalThis.fetch = real;
  }
});

test("measures() returns metric -> value from /api/measures/component", async (t) => {
  const { calls } = stubFetch(t, {
    "/api/measures/component": {
      body: {
        component: {
          measures: [
            { metric: "bugs", value: "3" },
            { metric: "coverage", value: "81.5" },
            { metric: "ncloc" }
          ]
        }
      }
    }
  });

  const result = await client().measures();
  assert.deepEqual(result, { bugs: "3", coverage: "81.5" });
  assert.equal(calls[0]?.path, "/api/measures/component");
});

test("the token is sent as Bearer and an HTTP 403 rejects naming the path and status", async (t) => {
  const { calls } = stubFetch(t, {
    "/api/qualitygates/project_status": { status: 403, body: { errors: [{ msg: "Insufficient privileges" }] } }
  });

  await assert.rejects(client().gate(), (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.match(error.message, /\/api\/qualitygates\/project_status/);
    assert.match(error.message, /403/);
    return true;
  });
  assert.equal(calls[0]?.authorization, "Bearer tok");
});