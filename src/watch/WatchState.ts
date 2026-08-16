import { NormalizedWatchEvent, WatchIssue } from "./WatchEventTypes";

export class WatchState {
  private events: NormalizedWatchEvent[] = [];
  private issuesByFile = new Map<string, WatchIssue[]>();
  private impactedByFile = new Map<string, string[]>();
  private readonly maxEvents = 200;

  public addEvent(event: NormalizedWatchEvent): void {
    this.events.unshift(event);

    if (this.events.length > this.maxEvents) {
      this.events = this.events.slice(0, this.maxEvents);
    }

    if (event.type === "analysis_result" && event.filePath) {
      this.issuesByFile.set(event.filePath, event.issues);
    }

    if (event.type === "dependency_impact" && event.filePath) {
      this.impactedByFile.set(event.filePath, event.impactedFiles);
    }

    if (event.type === "file_deleted" && event.filePath) {
      this.issuesByFile.delete(event.filePath);
      this.impactedByFile.delete(event.filePath);
    }
  }

  public getEvents(): NormalizedWatchEvent[] {
    return [...this.events];
  }

  public getIssuesByFile(): Map<string, WatchIssue[]> {
    return new Map(this.issuesByFile);
  }

  public getIssuesForFile(filePath: string): WatchIssue[] {
    return this.issuesByFile.get(filePath) || [];
  }

  public getTotalIssueCount(): number {
    let total = 0;

    for (const issues of this.issuesByFile.values()) {
      total += issues.length;
    }

    return total;
  }

  /**
   * Optimistic resolution: drop a single issue once its fix has been applied,
   * so the status-bar total reflects the resolution immediately — without
   * waiting for the next save-triggered re-scan (which reconciles the list
   * authoritatively). Returns true if an issue was actually removed.
   *
   * Matches by stable id when both carry one, else by (line, message). File
   * paths are matched case-insensitively (Windows fsPath casing differs
   * between the backend event and the editor document).
   */
  public resolveIssue(
    filePath: string,
    issue: { id?: string; line?: number | null; message?: string },
  ): boolean {
    const key = this.findFileKey(filePath);
    if (!key) return false;

    const list = this.issuesByFile.get(key)!;
    const next = list.filter((i) => !WatchState.sameIssue(i, issue));
    if (next.length === list.length) return false;

    this.issuesByFile.set(key, next);
    return true;
  }

  private findFileKey(filePath: string): string | undefined {
    if (this.issuesByFile.has(filePath)) return filePath;
    const target = filePath.toLowerCase();
    for (const k of this.issuesByFile.keys()) {
      if (k.toLowerCase() === target) return k;
    }
    return undefined;
  }

  private static sameIssue(
    a: WatchIssue,
    b: { id?: string; line?: number | null; message?: string },
  ): boolean {
    if (a.id && b.id) return a.id === b.id;
    const sameLine = (a.line ?? null) === (b.line ?? null);
    const sameMsg  = (a.message ?? "").trim() === (b.message ?? "").trim();
    return sameLine && sameMsg;
  }

  public clear(): void {
    this.events = [];
    this.issuesByFile.clear();
    this.impactedByFile.clear();
  }
}