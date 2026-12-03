/** Injected time source so business rules can be tested with fixed instants. */
export interface Clock {
  now(): Date;
}

export const systemClock: Clock = {
  now: () => new Date(),
};
