export const RIDE_ROUNDS_QUEUE = "ride-rounds";
export const ROUND_TIMEOUT_JOB = "round-timeout";

// BullMQ rejects job ids containing ":", so we can't just do `${rideId}:${round}`
export const roundTimeoutJobId = (rideId: string, round: number): string =>
  `${rideId}-round-${round}`;
