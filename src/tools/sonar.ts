/** What the crew needs from SonarQube Cloud. The live client reads the public Web API; keyless mode swaps in a stand-in. */
export interface WorkItem {
  /** Stable across line moves: rule + file. */
  readonly key: string;
  readonly source: "sonar-issue" | "sonar-hotspot" | "test" | "coverage";
  readonly rule: string;
  readonly file: string;
  readonly line?: number;
  readonly message: string;
  readonly severity: "BLOCKER" | "CRITICAL" | "MAJOR" | "MINOR" | "INFO";
  readonly type: string;
}

export type GateStatus = "OK" | "ERROR" | "WARN" | "NONE";

export interface GateResult {
  readonly status: GateStatus;
  readonly conditions: ReadonlyArray<{ readonly metric: string; readonly status: string; readonly actual?: string; readonly threshold?: string }>;
}

export interface SonarClient {
  openItems(): Promise<WorkItem[]>;
  gate(): Promise<GateResult>;
  /** The revision (git sha) of the latest finished analysis of the main branch, if any. */
  latestAnalysedRevision(): Promise<string | undefined>;
  /** Whole-repository measures (metric -> value) as SonarQube Cloud reports them; used for the morning report's Code health section. */
  measures(): Promise<Record<string, string>>;
  projectUrl(): string;
}

const SEVERITY_ORDER: Record<WorkItem["severity"], number> = { BLOCKER: 0, CRITICAL: 1, MAJOR: 2, MINOR: 3, INFO: 4 };

/** Within one severity: broken behaviour first, then security, then the rest; missing tests last. */
const SOURCE_ORDER: Record<WorkItem["source"], number> = { test: 0, "sonar-issue": 1, "sonar-hotspot": 1, coverage: 3 };
const TYPE_ORDER: Record<string, number> = { BUG: 0, VULNERABILITY: 1, SECURITY_HOTSPOT: 2, CODE_SMELL: 3 };

export function bySeverity(a: WorkItem, b: WorkItem): number {
  return (
    SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
    SOURCE_ORDER[a.source] - SOURCE_ORDER[b.source] ||
    (TYPE_ORDER[a.type] ?? 4) - (TYPE_ORDER[b.type] ?? 4) ||
    a.key.localeCompare(b.key)
  );
}

interface IssuesResponse {
  readonly issues: ReadonlyArray<{ rule: string; severity: WorkItem["severity"]; component: string; line?: number; message: string; type: string }>;
}
interface HotspotsResponse {
  readonly hotspots: ReadonlyArray<{ ruleKey?: string; securityCategory?: string; component: string; line?: number; message: string; vulnerabilityProbability?: string }>;
}
interface GateResponse {
  readonly projectStatus: { status: GateStatus; conditions?: GateResult["conditions"] };
}
interface TreeResponse {
  readonly components: ReadonlyArray<{ key: string; path?: string; measures: ReadonlyArray<{ metric: string; value?: string; period?: { value: string } }> }>;
}
interface AnalysesResponse {
  readonly analyses: ReadonlyArray<{ date: string; revision?: string }>;
}
interface MeasuresResponse {
  readonly component: { measures: ReadonlyArray<{ metric: string; value?: string }> };
}

export class SonarCloudClient implements SonarClient {
  readonly #baseUrl: string;
  readonly #projectKey: string;
  readonly #token: string | undefined;
  readonly #sourceDirs: readonly string[];

  constructor(options: { baseUrl: string; projectKey: string; token?: string; sourceDirs?: readonly string[] }) {
    this.#baseUrl = options.baseUrl;
    this.#projectKey = options.projectKey;
    this.#token = options.token;
    this.#sourceDirs = options.sourceDirs ?? ["src/"];
  }

  projectUrl(): string {
    return `${this.#baseUrl}/project/overview?id=${encodeURIComponent(this.#projectKey)}`;
  }

  async openItems(): Promise<WorkItem[]> {
    const issues = await this.#get<IssuesResponse>("/api/issues/search", {
      componentKeys: this.#projectKey,
      resolved: "false",
      ps: "100",
      types: "BUG,VULNERABILITY,CODE_SMELL"
    });
    const hotspots = await this.#get<HotspotsResponse>("/api/hotspots/search", { projectKey: this.#projectKey, status: "TO_REVIEW", ps: "100" });
    const items: WorkItem[] = issues.issues.map((issue) => ({
      key: `${issue.rule}:${this.#file(issue.component)}`,
      source: "sonar-issue",
      rule: issue.rule,
      file: this.#file(issue.component),
      line: issue.line,
      message: issue.message,
      severity: issue.severity,
      type: issue.type
    }));
    for (const hotspot of hotspots.hotspots) {
      const rule = hotspot.ruleKey ?? `hotspot:${hotspot.securityCategory ?? "unknown"}`;
      items.push({
        key: `${rule}:${this.#file(hotspot.component)}`,
        source: "sonar-hotspot",
        rule,
        file: this.#file(hotspot.component),
        line: hotspot.line,
        message: hotspot.message,
        severity: hotspot.vulnerabilityProbability === "HIGH" ? "CRITICAL" : "MAJOR",
        type: "SECURITY_HOTSPOT"
      });
    }
    items.push(...(await this.#coverageItems()));
    return dedupe(items);
  }

  /**
   * When the gate's coverage condition fails, every source file with uncovered new lines becomes a work item:
   * "add tests for this file". Without a failing coverage condition, nothing is added.
   */
  async #coverageItems(): Promise<WorkItem[]> {
    const gate = await this.gate().catch(() => undefined);
    const condition = gate?.conditions.find((c) => c.metric === "new_coverage" || c.metric === "coverage");
    if (condition?.status !== "ERROR") return [];
    const tree = await this.#get<TreeResponse>("/api/measures/component_tree", {
      component: this.#projectKey,
      qualifiers: "FIL",
      metricKeys: "new_uncovered_lines,new_lines_to_cover,uncovered_lines",
      ps: "100"
    });
    const items: WorkItem[] = [];
    for (const component of tree.components) {
      const file = component.path ?? this.#file(component.key);
      if (!this.#sourceDirs.some((dir) => file.startsWith(dir))) continue;
      const measure = (name: string) => component.measures.find((m) => m.metric === name);
      const uncovered = Number(measure("new_uncovered_lines")?.period?.value ?? measure("uncovered_lines")?.value ?? "0");
      if (!(uncovered > 0)) continue;
      items.push({
        key: `coverage:${file}`,
        source: "coverage",
        rule: "coverage",
        file,
        message: `${uncovered} line(s) of new code have no test, and the quality gate needs ${condition.threshold ?? "80"}% coverage on new code`,
        severity: "MAJOR",
        type: "COVERAGE"
      });
    }
    return items;
  }

  async gate(): Promise<GateResult> {
    const response = await this.#get<GateResponse>("/api/qualitygates/project_status", { projectKey: this.#projectKey });
    // The Web API names the fields metricKey / actualValue / errorThreshold; keep our shorter names.
    const conditions = (response.projectStatus.conditions ?? []).map((raw) => {
      const c = raw as { metric?: string; metricKey?: string; status: string; actual?: string; actualValue?: string; threshold?: string; errorThreshold?: string };
      return { metric: c.metric ?? c.metricKey ?? "", status: c.status, actual: c.actual ?? c.actualValue, threshold: c.threshold ?? c.errorThreshold };
    });
    return { status: response.projectStatus.status, conditions };
  }

  async latestAnalysedRevision(): Promise<string | undefined> {
    const response = await this.#get<AnalysesResponse>("/api/project_analyses/search", { project: this.#projectKey, ps: "1" });
    return response.analyses[0]?.revision;
  }

  async measures(): Promise<Record<string, string>> {
    const response = await this.#get<MeasuresResponse>("/api/measures/component", {
      component: this.#projectKey,
      metricKeys: "bugs,vulnerabilities,code_smells,security_hotspots,coverage,reliability_rating,security_rating,sqale_rating,ncloc"
    });
    const result: Record<string, string> = {};
    for (const measure of response.component.measures) {
      if (measure.value !== undefined) result[measure.metric] = measure.value;
    }
    return result;
  }

  #file(component: string): string {
    const prefix = `${this.#projectKey}:`;
    return component.startsWith(prefix) ? component.slice(prefix.length) : component;
  }

  async #get<T>(path: string, query: Record<string, string>): Promise<T> {
    const url = `${this.#baseUrl}${path}?${new URLSearchParams(query).toString()}`;
    const headers: Record<string, string> = { accept: "application/json" };
    if (this.#token) headers["authorization"] = `Bearer ${this.#token}`;
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`SonarQube Cloud ${path} answered HTTP ${response.status}`);
    return (await response.json()) as T;
  }
}

export function dedupe(items: readonly WorkItem[]): WorkItem[] {
  const seen = new Map<string, WorkItem>();
  for (const item of items) if (!seen.has(item.key)) seen.set(item.key, item);
  return [...seen.values()];
}
