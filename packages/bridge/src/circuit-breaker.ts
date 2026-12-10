export type CircuitState = "closed" | "open" | "half-open";

export class PeerCircuitBreaker {
  private state: CircuitState = "closed";
  private failures = 0;
  private lastFailureAt = 0;

  constructor(
    private readonly failureThreshold = 3,
    private readonly cooldownMs = 15_000
  ) {}

  public getState(now = Date.now()): CircuitState {
    if (this.state === "open" && now - this.lastFailureAt >= this.cooldownMs) {
      this.state = "half-open";
    }
    return this.state;
  }

  public canExecute(now = Date.now()): boolean {
    const current = this.getState(now);
    return current === "closed" || current === "half-open";
  }

  public recordSuccess(): void {
    this.failures = 0;
    this.state = "closed";
  }

  public recordFailure(now = Date.now()): void {
    this.failures += 1;
    this.lastFailureAt = now;
    if (this.failures >= this.failureThreshold || this.state === "half-open") {
      this.state = "open";
    }
  }
}
