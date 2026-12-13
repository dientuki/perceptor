// Spec 140, NFR-1
export type RequestPriority = 'foreground' | 'background';

interface Start {
  at: number;
  priority: RequestPriority;
}

// Spec 140, NFR-1
export class RequestGate {
  private starts: Start[] = [];
  private pausedUntil = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly queues: Record<RequestPriority, (() => void)[]> = {
    foreground: [],
    background: [],
  };

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly backgroundLimit: number = Math.ceil(limit / 2),
  ) {}

  wait(priority: RequestPriority = 'foreground'): Promise<void> {
    return new Promise((resolve) => {
      this.queues[priority].push(resolve);
      this.pump();
    });
  }

  pause(ms: number): void {
    this.pausedUntil = Math.max(this.pausedUntil, Date.now() + ms);
  }

  private pump(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    for (;;) {
      const priority: RequestPriority =
        this.queues.foreground.length > 0 ? 'foreground' : 'background';
      if (this.queues[priority].length === 0) return;

      const now = Date.now();
      this.starts = this.starts.filter(
        (start) => now - start.at < this.windowMs,
      );
      const delay =
        Math.max(this.opensAt(priority, now), this.pausedUntil) - now;
      if (delay > 0) {
        this.timer = setTimeout(() => this.pump(), delay);
        return;
      }
      this.starts.push({ at: now, priority });
      this.queues[priority].shift()?.();
    }
  }

  private opensAt(priority: RequestPriority, now: number): number {
    const total =
      this.starts.length < this.limit ? now : this.starts[0].at + this.windowMs;
    if (priority === 'foreground') return total;
    const background = this.starts.filter(
      (start) => start.priority === 'background',
    );
    if (background.length < this.backgroundLimit) return total;
    return Math.max(total, background[0].at + this.windowMs);
  }
}
