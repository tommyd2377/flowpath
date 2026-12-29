export type IssueEvent = 'connecting' | 'connected' | 'ended' | 'interrupted' | 'headlines' | 'story' | 'screen action' | 'screen interrupted' | 'voice error' | 'time warning' | 'extension requested' | 'extension added' | 'extension declined';
type Entry = { at: number; event: IssueEvent };
export type IssueMark = { id: number; at: number; entries: Entry[] };

// Public reports contain operational events only. No dialogue, titles, IDs or audio.
export class NewsIssueLog {
  private recent: Entry[] = [];
  private listeners = new Set<() => void>();
  private version = 0;
  private nextID = 1;
  private recording = false;
  private endedAt = 0;
  private markingTimer?: ReturnType<typeof setTimeout>;
  private capturing?: IssueMark;
  marking = false;
  marks: IssueMark[] = [];
  constructor(private now = Date.now) {}
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  snapshot = () => this.version;
  private changed() { this.version++; this.listeners.forEach(listener => listener()); }
  begin(interview: boolean) {
    clearTimeout(this.markingTimer); this.marking = false; this.capturing = undefined;
    this.recording = !interview; this.recent = []; this.endedAt = 0; this.record('connecting');
  }
  record(event: IssueEvent) {
    if (!this.recording) return;
    const at = this.now(); const entry = { at, event };
    this.recent = [...this.recent.filter(item => at - item.at <= 90_000), entry].slice(-100);
    let updated = false;
    const mark = this.capturing;
    if (mark && at >= mark.at && at - mark.at <= 10_000 && mark.entries.length < 150) { mark.entries.push(entry); updated = true; }
    if (updated) this.changed();
  }
  end() {
    if (!this.recording) return;
    this.record('ended'); this.recording = false; this.endedAt = this.now(); this.capturing = undefined;
    clearTimeout(this.markingTimer); this.marking = false; this.changed();
  }
  mark() {
    const at = this.now();
    if (!this.recording || this.marks.length >= 5 || this.marks.some(mark => at - mark.at < 10_000)) return;
    this.marks = [...this.marks, { id: this.nextID++, at, entries: this.recent.filter(entry => at - entry.at <= 90_000) }];
    this.capturing = this.marks.at(-1);
    this.marking = true; clearTimeout(this.markingTimer);
    this.markingTimer = setTimeout(() => { this.marking = false; this.changed(); }, 10_000);
    this.markingTimer.unref?.(); this.changed();
  }
  recentReport(): IssueMark | null {
    return this.endedAt && this.now() - this.endedAt <= 90_000 ? { id: 0, at: this.endedAt, entries: [...this.recent] } : null;
  }
  discard(ids: number[]) {
    if (this.capturing && ids.includes(this.capturing.id)) {
      this.capturing = undefined; clearTimeout(this.markingTimer); this.marking = false;
    }
    this.marks = this.marks.filter(mark => !ids.includes(mark.id)); this.changed();
  }
  clear() { clearTimeout(this.markingTimer); this.marking = false; this.capturing = undefined; this.marks = []; this.recent = []; this.endedAt = 0; this.recording = false; this.changed(); }
}

export function issueReport(category: string, note: string, marks: IssueMark[], includeDetails: boolean) {
  return ['FlowPath News web issue', 'Category: ' + category, note.trim().slice(0, 1000), ...(includeDetails ? [...marks].sort((a, b) => a.at - b.at).map((mark, index) =>
    'Issue ' + (index + 1) + ' · ' + new Date(mark.at).toISOString() + '\n' + mark.entries.map(entry =>
      ((entry.at - mark.at) / 1000).toFixed(1) + 's · ' + entry.event).join('\n')) : [])].filter(Boolean).join('\n\n');
}
