export interface AppConfig {
  port: number;
  postgres: {
    host: string;
    port: number;
    user: string;
    password: string;
    database: string;
  };
  redis: {
    host: string;
    port: number;
  };
  ride: {
    acceptTimeoutMs: number;
    maxRounds: number;
    initialRadiusKm: number;
    radiusStepKm: number;
    candidatesPerRound: number;
  };
}

export default (): AppConfig => ({
  port: parseInt(process.env.PORT ?? "3000", 10),
  postgres: {
    host: process.env.POSTGRES_HOST ?? "localhost",
    port: parseInt(process.env.POSTGRES_PORT ?? "5432", 10),
    user: process.env.POSTGRES_USER ?? "vybe",
    password: process.env.POSTGRES_PASSWORD ?? "vybe",
    database: process.env.POSTGRES_DB ?? "vybe_cabs",
  },
  redis: {
    host: process.env.REDIS_HOST ?? "localhost",
    port: parseInt(process.env.REDIS_PORT ?? "6379", 10),
  },
  ride: {
    acceptTimeoutMs: parseInt(process.env.RIDE_ACCEPT_TIMEOUT_MS ?? "15000", 10),
    maxRounds: parseInt(process.env.RIDE_MAX_ROUNDS ?? "3", 10),
    initialRadiusKm: parseFloat(process.env.RIDE_INITIAL_RADIUS_KM ?? "3"),
    radiusStepKm: parseFloat(process.env.RIDE_RADIUS_STEP_KM ?? "2"),
    candidatesPerRound: parseInt(process.env.RIDE_CANDIDATES_PER_ROUND ?? "5", 10),
  },
});
