export interface SonarIssue {
  component: string;
  line?: number;
  rule: string;
  message: string;
  severity: string;
}

export interface SonarHotspot {
  component: string;
  line?: number;
  ruleKey: string;
  message: string;
  vulnerabilityProbability: string;
}

export interface QualityGateCondition {
  metricKey: string;
  status: string;
  actualValue?: string;
}

export class Sonar {
  private url: string;
  private token?: string;
  private fetchFn: typeof fetch;

  constructor(opts: { url: string; token?: string; fetchFn?: typeof fetch }) {
    this.url = opts.url.endsWith('/') ? opts.url.slice(0, -1) : opts.url;
    this.token = opts.token;
    this.fetchFn = opts.fetchFn || globalThis.fetch;
  }

  private get headers(): Record<string, string> {
    const h: Record<string, string> = { Accept: 'application/json' };
    if (this.token) {
      h['Authorization'] = `Bearer ${this.token}`;
    }
    return h;
  }

  async issuesByFile(project: string): Promise<Record<string, SonarHotspot[]>> {
    try {
      const res = await this.fetchFn(
        `${this.url}/api/issues/search?componentKeys=${project}&resolved=false&ps=500`,
        { headers: this.headers }
      );
      if (!res.ok) return {};
      const data = (await res.json()) as { issues?: SonarIssue[] };
      const issues = data.issues || [];
      const result: Record<string, SonarHotspot[]> = {};
      for (const issue of issues) {
        const file = issue.component.startsWith(`${project}:`)
          ? issue.component.substring(project.length + 1)
          : issue.component;
        if (!result[file]) result[file] = [];
        result[file].push({
          component: issue.component,
          line: issue.line,
          ruleKey: issue.rule,
          message: issue.message,
          vulnerabilityProbability: issue.severity,
        });
      }
      return result;
    } catch {
      return {};
    }
  }

  async hotspotsByFile(project: string): Promise<Record<string, SonarHotspot[]>> {
    try {
      const res = await this.fetchFn(
        `${this.url}/api/hotspots/search?projectKey=${project}&ps=500`,
        { headers: this.headers }
      );
      if (!res.ok) return {};
      const data = (await res.json()) as { hotspots?: SonarHotspot[] };
      const hotspots = data.hotspots || [];
      const result: Record<string, SonarHotspot[]> = {};
      for (const hs of hotspots) {
        const file = hs.component.startsWith(`${project}:`)
          ? hs.component.substring(project.length + 1)
          : hs.component;
        if (!result[file]) result[file] = [];
        result[file].push(hs);
      }
      return result;
    } catch {
      return {};
    }
  }

  async qualityGate(
    project: string,
    pullRequest?: string
  ): Promise<{ status: 'OK' | 'ERROR' | 'WARN' | 'NONE'; conditions: { metric: string; status: string; actual?: string }[] }> {
    try {
      let url = `${this.url}/api/qualitygates/project_status?projectKey=${project}`;
      if (pullRequest) url += `&pullRequest=${pullRequest}`;
      const res = await this.fetchFn(url, { headers: this.headers });
      if (!res.ok) return { status: 'NONE', conditions: [] };
      const data = (await res.json()) as { projectStatus: { status: 'OK' | 'ERROR' | 'WARN'; conditions?: QualityGateCondition[] } };
      const status = data.projectStatus;
      return {
        status: status.status,
        conditions: (status.conditions || []).map((c) => ({
          metric: c.metricKey,
          status: c.status,
          actual: c.actualValue,
        })),
      };
    } catch {
      return { status: 'NONE', conditions: [] };
    }
  }
}
