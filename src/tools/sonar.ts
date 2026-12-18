/** What the crew needs from SonarQube Cloud. The live client reads the public Web API; keyless mode swaps in a stand-in. */
export interface WorkItem {
  /** Stable across line moves: rule + file. */
  readonly key: string;
  readonly source: "sonar-issue" | "sonar-hotspot" | "test";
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
  projectUrl(): string;
}

const SEVERITY_ORDER: Record<WorkItem["severity"], number> = { BLOCKER: 0, CRITICAL: 1, MAJOR: 2, MINOR: 3, INFO: 4 };

export function bySeverity(a: WorkItem, b: WorkItem): number {
  return SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || a.key.localeCompare(b.key);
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
interface AnalysesResponse {
  readonly analyses: ReadonlyArray<{ date: string; revision?: string }>;
}

export class SonarCloudClient implements SonarClient {
  readonly #baseUrl: string;
  readonly #projectKey: string;
  readonly #token: string | undefined;

  constructor(options: { baseUrl: string; projectKey: string; token?: string }) {
    this.#baseUrl = options.baseUrl;
    this.#projectKey = options.projectKey;
    this.#token = options.token;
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
    return dedupe(items);
  }

  async gate(): Promise<GateResult> {
    const response = await this.#get<GateResponse>("/api/qualitygates/project_status", { projectKey: this.#projectKey });
    return { status: response.projectStatus.status, conditions: response.projectStatus.conditions ?? [] };
  }

  async latestAnalysedRevision(): Promise<string | undefined> {
    const response = await this.#get<AnalysesResponse>("/api/project_analyses/search", { project: this.#projectKey, ps: "1" });
    return response.analyses[0]?.revision;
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
