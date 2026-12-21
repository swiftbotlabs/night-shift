/**
 * SonarQube Cloud reader: turns the public Web API into work items, the quality gate, the latest analysed
 * revision and the whole-repository measures. Keyless mode (src/keyless/fake-sonar.ts) implements the same
 * SonarClient interface.
 */

export interface WorkItem {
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
  readonly conditions: ReadonlyArray<{ metric: string; status: string; actual?: string; threshold?: string }>;
}

export interface SonarClient {
  openItems(): Promise<WorkItem[]>;
  gate(): Promise<GateResult>;
  latestAnalysedRevision(): Promise<string | undefined>;
  measures(): Promise<Record<string, string>>;
  projectUrl(): string;
}

const SEVERITY_ORDER: Record<WorkItem["severity"], number> = {
  BLOCKER: 0,
  CRITICAL: 1,
  MAJOR: 2,
  MINOR: 3,
  INFO: 4
};

const SOURCE_ORDER: Record<WorkItem["source"], number> = {
  test: 0,
  "sonar-issue": 1,
  "sonar-hotspot": 1,
  coverage: 3
};

const TYPE_ORDER: Record<string, number> = {
  BUG: 0,
  VULNERABILITY: 1,
  SECURITY_HOTSPOT: 2,
  CODE_SMELL: 3
};

/** Sort comparator: severity, then source, then type, then key. */
export function bySeverity(a: WorkItem, b: WorkItem): number {
  const severity = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
  if (severity !== 0) return severity;
  const source = SOURCE_ORDER[a.source] - SOURCE_ORDER[b.source];
  if (source !== 0) return source;
  const type = (TYPE_ORDER[a.type] ?? 4) - (TYPE_ORDER[b.type] ?? 4);
  if (type !== 0) return type;
  return a.key.localeCompare(b.key);
}

/** Keep the first item per key, in order. */
export function dedupe(items: readonly WorkItem[]): WorkItem[] {
  const seen = new Set<string>();
  const result: WorkItem[] = [];
  for (const item of items) {
    if (seen.has(item.key)) continue;
    seen.add(item.key);
    result.push(item);
  }
  return result;
}

interface SonarIssue {
  readonly rule?: string;
  readonly severity?: WorkItem["severity"];
  readonly component?: string;
  readonly line?: number;
  readonly message?: string;
  readonly type?: string;
}

interface SonarHotspot {
  readonly ruleKey?: string;
  readonly securityCategory?: string;
  readonly component?: string;
  readonly line?: number;
  readonly message?: string;
  readonly vulnerabilityProbability?: string;
}

interface SonarGateCondition {
  readonly metric?: string;
  readonly metricKey?: string;
  readonly status?: string;
  readonly actual?: string;
  readonly actualValue?: string;
  readonly threshold?: string;
  readonly errorThreshold?: string;
}

interface SonarGateResponse {
  readonly projectStatus?: {
    readonly status?: GateStatus;
    readonly conditions?: readonly SonarGateCondition[];
  };
}

interface SonarAnalysis {
  readonly revision?: string;
}

interface SonarMeasure {
  readonly metric?: string;
  readonly value?: string;
  readonly period?: { readonly value?: string };
}

interface SonarTreeComponent {
  readonly key?: string;
  readonly path?: string;
  readonly measures?: readonly SonarMeasure[];
}

interface SonarClientOptions {
  readonly baseUrl: string;
  readonly projectKey: string;
  readonly token?: string;
  readonly sourceDirs?: readonly string[];
}

const DEFAULT_SOURCE_DIRS: readonly string[] = ["src/"];

export class SonarCloudClient implements SonarClient {
  readonly #baseUrl: string;
  readonly #projectKey: string;
  readonly #token: string | undefined;
  readonly #sourceDirs: readonly string[];

  constructor(options: SonarClientOptions) {
    this.#baseUrl = options.baseUrl;
    this.#projectKey = options.projectKey;
    this.#token = options.token;
    this.#sourceDirs = options.sourceDirs ?? DEFAULT_SOURCE_DIRS;
  }

  async #get<T>(path: string, query: Record<string, string>): Promise<T> {
    const url = `${this.#baseUrl}${path}?${new URLSearchParams(query)}`;
    const headers: Record<string, string> = { accept: "application/json" };
    if (this.#token !== undefined) headers["authorization"] = `Bearer ${this.#token}`;
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error(`SonarQube Cloud ${path} answered HTTP ${response.status}`);
    return (await response.json()) as T;
  }

  /** Strip a leading "<projectKey>:" from a component key. */
  #file(component: string | undefined): string {
    const prefix = `${this.#projectKey}:`;
    if (component !== undefined && component.startsWith(prefix)) return component.slice(prefix.length);
    return component ?? "";
  }

  projectUrl(): string {
    return `${this.#baseUrl}/project/overview?id=${encodeURIComponent(this.#projectKey)}`;
  }

  async openItems(): Promise<WorkItem[]> {
    const items: WorkItem[] = [];

    const issues = await this.#get<{ readonly issues?: readonly SonarIssue[] }>("/api/issues/search", {
      componentKeys: this.#projectKey,
      resolved: "false",
      ps: "100",
      types: "BUG,VULNERABILITY,CODE_SMELL"
    });
    for (const issue of issues.issues ?? []) {
      const file = this.#file(issue.component);
      const rule = issue.rule ?? "";
      items.push({
        key: `${rule}:${file}`,
        source: "sonar-issue",
        rule,
        file,
        ...(issue.line !== undefined ? { line: issue.line } : {}),
        message: issue.message ?? "",
        severity: issue.severity ?? "MAJOR",
        type: issue.type ?? ""
      });
    }

    const hotspots = await this.#get<{ readonly hotspots?: readonly SonarHotspot[] }>("/api/hotspots/search", {
      projectKey: this.#projectKey,
      status: "TO_REVIEW",
      ps: "100"
    });
    for (const hotspot of hotspots.hotspots ?? []) {
      const file = this.#file(hotspot.component);
      const rule = hotspot.ruleKey ?? `hotspot:${hotspot.securityCategory ?? "unknown"}`;
      items.push({
        key: `${rule}:${file}`,
        source: "sonar-hotspot",
        rule,
        file,
        ...(hotspot.line !== undefined ? { line: hotspot.line } : {}),
        message: hotspot.message ?? "",
        severity: hotspot.vulnerabilityProbability === "HIGH" ? "CRITICAL" : "MAJOR",
        type: "SECURITY_HOTSPOT"
      });
    }

    items.push(...(await this.#coverageItems()));
    return dedupe(items);
  }

  /** Coverage work items, only while the gate's new_coverage (or coverage) condition is ERROR. */
  async #coverageItems(): Promise<WorkItem[]> {
    let gate: GateResult;
    try {
      gate = await this.gate();
    } catch {
      return [];
    }
    const condition = gate.conditions.find((one) => one.metric === "new_coverage" || one.metric === "coverage");
    if (condition?.status !== "ERROR") return [];

    const tree = await this.#get<{ readonly components?: readonly SonarTreeComponent[] }>("/api/measures/component_tree", {
      component: this.#projectKey,
      qualifiers: "FIL",
      metricKeys: "new_uncovered_lines,new_lines_to_cover,uncovered_lines",
      ps: "100"
    });

    const items: WorkItem[] = [];
    for (const component of tree.components ?? []) {
      const file = component.path ?? this.#file(component.key);
      if (!this.#sourceDirs.some((dir) => file.startsWith(dir))) continue;
      const measures = new Map<string, SonarMeasure>();
      for (const measure of component.measures ?? []) {
        if (measure.metric !== undefined) measures.set(measure.metric, measure);
      }
      const uncovered = Number(
        measures.get("new_uncovered_lines")?.period?.value ?? measures.get("uncovered_lines")?.value ?? "0"
      );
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
    const response = await this.#get<SonarGateResponse>("/api/qualitygates/project_status", {
      projectKey: this.#projectKey
    });
    const projectStatus = response.projectStatus ?? { status: "NONE" as GateStatus };
    const conditions = (projectStatus.conditions ?? []).map((condition) => ({
      metric: condition.metric ?? condition.metricKey ?? "",
      status: condition.status ?? "",
      ...(condition.actual ?? condition.actualValue !== undefined ? { actual: condition.actual ?? condition.actualValue } : {}),
      ...(condition.threshold ?? condition.errorThreshold !== undefined ? { threshold: condition.threshold ?? condition.errorThreshold } : {})
    }));
    return { status: projectStatus.status ?? "NONE", conditions };
  }

  async latestAnalysedRevision(): Promise<string | undefined> {
    const response = await this.#get<{ readonly analyses?: readonly SonarAnalysis[] }>("/api/project_analyses/search", {
      project: this.#projectKey,
      ps: "1"
    });
    return response.analyses?.[0]?.revision;
  }

  async measures(): Promise<Record<string, string>> {
    const response = await this.#get<{ readonly component?: { readonly measures?: readonly SonarMeasure[] } }>(
      "/api/measures/component",
      {
        component: this.#projectKey,
        metricKeys: "bugs,vulnerabilities,code_smells,security_hotspots,coverage,reliability_rating,security_rating,sqale_rating,ncloc"
      }
    );
    const result: Record<string, string> = {};
    for (const measure of response.component?.measures ?? []) {
      if (measure.metric !== undefined && measure.value !== undefined) result[measure.metric] = measure.value;
    }
    return result;
  }
}
