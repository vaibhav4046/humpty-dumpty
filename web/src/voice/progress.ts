/** Folds per-file Hugging Face download events into one monotonic 0..100 figure. */
export interface HfProgressEvent {
  status: string;
  file?: string;
  loaded?: number;
  total?: number;
  /** 0..100, present on v4 aggregate `progress_total` events. */
  progress?: number;
}

export class ProgressAggregator {
  private readonly files = new Map<string, { loaded: number; total: number }>();
  private last = 0;

  constructor(private readonly emit: (pct: number) => void) {}

  update(ev: HfProgressEvent): void {
    if (ev.status === 'progress_total' && typeof ev.progress === 'number') return this.push(Math.min(99, ev.progress));
    if (ev.status === 'progress' && ev.file && ev.total && ev.total > 0) {
      this.files.set(ev.file, { loaded: ev.loaded ?? 0, total: ev.total });
    } else if (ev.status === 'done' && ev.file) {
      const f = this.files.get(ev.file);
      if (f) this.files.set(ev.file, { loaded: f.total, total: f.total });
    } else return;
    let loaded = 0;
    let total = 0;
    for (const f of this.files.values()) {
      loaded += f.loaded;
      total += f.total;
    }
    this.push(Math.min(99, (loaded / total) * 100));
  }

  /** Models are ready. */
  finish(): void {
    this.push(100);
  }

  private push(pct: number): void {
    const v = Math.max(this.last, Math.round(pct));
    if (v === this.last && v !== 100) return;
    this.last = v;
    this.emit(v);
  }
}
