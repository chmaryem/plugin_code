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

  public clear(): void {
    this.events = [];
    this.issuesByFile.clear();
    this.impactedByFile.clear();
  }
}