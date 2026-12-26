/** Critically damped spring bank: every animated value in the app goes through one of these. */
export class SpringArray {
  readonly values: Float32Array;
  readonly targets: Float32Array;
  private readonly velocities: Float32Array;

  /** @param omega natural frequency (rad/s); settle time is roughly 4 / omega. */
  constructor(size: number, public omega: number) {
    this.values = new Float32Array(size);
    this.targets = new Float32Array(size);
    this.velocities = new Float32Array(size);
  }

  snap(): void {
    this.values.set(this.targets);
    this.velocities.fill(0);
  }

  update(dt: number): void {
    const decay = Math.exp(-this.omega * dt);
    for (let i = 0; i < this.values.length; i++) {
      const x = this.values[i] - this.targets[i];
      const temp = (this.velocities[i] + this.omega * x) * dt;
      this.velocities[i] = (this.velocities[i] - this.omega * temp) * decay;
      this.values[i] = this.targets[i] + (x + temp) * decay;
    }
  }
}

/** Single-value convenience wrapper. */
export class Spring {
  private readonly bank: SpringArray;
  constructor(initial: number, omega: number) {
    this.bank = new SpringArray(1, omega);
    this.bank.values[0] = initial;
    this.bank.targets[0] = initial;
  }
  get value(): number {
    return this.bank.values[0];
  }
  set target(v: number) {
    this.bank.targets[0] = v;
  }
  get target(): number {
    return this.bank.targets[0];
  }
  snap(v: number): void {
    this.bank.targets[0] = v;
    this.bank.snap();
  }
  update(dt: number): number {
    this.bank.update(dt);
    return this.bank.values[0];
  }
}
