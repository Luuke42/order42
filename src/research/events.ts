/**
 * Research instrumentation hooks -- DISABLED.
 *
 * The game calls `research.log(type, payload)` at meaningful moments (mode switches, zone entries,
 * laps, tricks, fights...). In this prototype NOTHING is recorded, stored or transmitted:
 * the default sink drops every event. See docs/RESEARCH.md for the plan to enable a consented,
 * ethics-approved sink later.
 */
export interface ResearchEvent { t: number; type: string; payload: Record<string, unknown> }

export interface EventSink { write(e: ResearchEvent): void }

/** Drops everything. This is the only sink shipped with the prototype. */
export class NullSink implements EventSink { write() { /* intentionally empty */ } }

/**
 * Developer-only console echo, enabled with `?debugEvents=1`. It prints to the local browser
 * console and keeps nothing.
 */
export class ConsoleSink implements EventSink {
  write(e: ResearchEvent) { console.debug('[event]', e.type, e.payload); }
}

export class ResearchLog {
  /** Hard switch: data collection is off in this prototype. */
  static readonly DATA_COLLECTION_ENABLED = false;
  private sink: EventSink;
  private t0 = performance.now();
  readonly condition: string | null;

  constructor() {
    const q = new URLSearchParams(location.search);
    this.sink = q.get('debugEvents') === '1' ? new ConsoleSink() : new NullSink();
    // Placeholder for future between-subject manipulations (e.g. ?condition=A). Not used yet.
    this.condition = q.get('condition');
  }

  log(type: string, payload: Record<string, unknown> = {}) {
    this.sink.write({ t: (performance.now() - this.t0) / 1000, type, payload });
  }
}
