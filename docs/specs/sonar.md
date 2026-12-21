# Spec: src/tools/sonar.ts (what the crew reads from SonarQube Cloud)

Purpose: turn SonarQube Cloud's public Web API into work items, the quality gate, the latest analysed revision and the
whole-repository measures. Keyless mode (src/keyless/fake-sonar.ts) implements the same SonarClient interface.

## Read these, and nothing else from src/: test/sonar.test.ts (it defines the behaviour), src/keyless/fake-sonar.ts lines 1-20.

## Exports (must not change; many modules import them)
- `interface WorkItem` (readonly fields): `key` (stable across line moves: "<rule>:<file>"), `source: "sonar-issue" | "sonar-hotspot" | "test" | "coverage"`,
  `rule`, `file`, `line?: number`, `message`, `severity: "BLOCKER" | "CRITICAL" | "MAJOR" | "MINOR" | "INFO"`, `type: string`.
- `type GateStatus = "OK" | "ERROR" | "WARN" | "NONE"`.
- `interface GateResult { status: GateStatus; conditions: ReadonlyArray<{ metric: string; status: string; actual?: string; threshold?: string }> }` (readonly).
- `interface SonarClient { openItems(): Promise<WorkItem[]>; gate(): Promise<GateResult>; latestAnalysedRevision(): Promise<string | undefined>
  (the git sha of the latest finished analysis of main); measures(): Promise<Record<string, string>>; projectUrl(): string }`.
- `bySeverity(a, b): number` (a sort comparator): severity BLOCKER < CRITICAL < MAJOR < MINOR < INFO; then source
  test 0, sonar-issue 1, sonar-hotspot 1, coverage 3; then type BUG 0, VULNERABILITY 1, SECURITY_HOTSPOT 2, CODE_SMELL 3, any other 4;
  then `a.key.localeCompare(b.key)`.
- `dedupe(items): WorkItem[]`: keep the first item per key, in order.
- `class SonarCloudClient implements SonarClient`, `constructor({ baseUrl, projectKey, token?, sourceDirs? })` (sourceDirs default ["src/"]).

## SonarCloudClient behaviour
- GET helper: url = baseUrl + path + "?" + URLSearchParams(query); headers `accept: application/json`, plus
  `authorization: Bearer <token>` only when a token is set; 30 s timeout (`AbortSignal.timeout(30000)`); not ok ->
  throw "SonarQube Cloud <path> answered HTTP <status>"; return the parsed JSON.
- file(component): strip a leading "<projectKey>:" if present.
- `projectUrl()` = "<baseUrl>/project/overview?id=<encodeURIComponent(projectKey)>".
- `openItems()`:
  1. `/api/issues/search` with componentKeys=<projectKey>, resolved=false, ps=100, types=BUG,VULNERABILITY,CODE_SMELL;
     each issue `{ rule, severity, component, line?, message, type }` -> item key "<rule>:<file>", source "sonar-issue",
     rule, file, line, message, severity, type.
  2. `/api/hotspots/search` with projectKey, status=TO_REVIEW, ps=100; each hotspot `{ ruleKey?, securityCategory?, component, line?,
     message, vulnerabilityProbability? }` -> rule = ruleKey ?? "hotspot:<securityCategory ?? unknown>", key "<rule>:<file>",
     source "sonar-hotspot", severity "CRITICAL" when vulnerabilityProbability is "HIGH" else "MAJOR", type "SECURITY_HOTSPOT".
  3. Coverage items (below) appended. Return `dedupe(all)`.
- Coverage items: read the gate (an error = no coverage items). Find the condition whose metric is "new_coverage" or "coverage";
  unless its status is "ERROR" return []. Else GET `/api/measures/component_tree` with component=<projectKey>, qualifiers=FIL,
  metricKeys=new_uncovered_lines,new_lines_to_cover,uncovered_lines, ps=100. For each component: file = path ?? file(key);
  skip it unless it starts with one of sourceDirs; uncovered = Number(new_uncovered_lines' period.value ?? uncovered_lines' value ?? "0");
  skip unless uncovered > 0; item key "coverage:<file>", source "coverage", rule "coverage", file, message
  "<uncovered> line(s) of new code have no test, and the quality gate needs <threshold ?? 80>% coverage on new code",
  severity "MAJOR", type "COVERAGE".
- `gate()`: GET `/api/qualitygates/project_status?projectKey=..`; response `{ projectStatus: { status, conditions? } }`. The Web API
  names condition fields metricKey / actualValue / errorThreshold; map each to `{ metric: metric ?? metricKey ?? "", status,
  actual: actual ?? actualValue, threshold: threshold ?? errorThreshold }`. Return `{ status, conditions }` (missing conditions = []).
- `latestAnalysedRevision()`: GET `/api/project_analyses/search` with project=<projectKey>, ps=1; return `analyses[0]?.revision`.
- `measures()`: GET `/api/measures/component` with component=<projectKey>, metricKeys=bugs,vulnerabilities,code_smells,
  security_hotspots,coverage,reliability_rating,security_rating,sqale_rating,ncloc; return metric -> value for measures that have a value.
- Type the JSON responses with small private interfaces. Keep SonarQube clean: no regex with nested quantifiers, sort with comparators.

## Tests that define the behaviour
test/sonar.test.ts (stubs global fetch), plus the whole suite and `npm run plug-test`.
