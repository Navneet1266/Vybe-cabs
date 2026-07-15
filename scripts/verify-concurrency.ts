/**
 * Fires a bunch of concurrent accept requests at the same ride and checks
 * that exactly one of them wins.
 *
 * Usage:
 *   1. docker-compose up -d
 *   2. npm run start:dev   (in another terminal)
 *   3. npm run verify:concurrency
 *
 * Exits 0 with a summary table if exactly one driver won, non-zero otherwise.
 */

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
const DRIVER_COUNT = Number(process.env.DRIVER_COUNT ?? 8);
const BASE_LAT = 12.9716;
const BASE_LNG = 77.5946;

interface DriverRecord {
  id: string;
  name: string;
}

async function json<T>(res: Response): Promise<T> {
  const text = await res.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`Expected JSON, got: ${text}`);
  }
}

async function registerDriver(index: number): Promise<DriverRecord> {
  const jitter = () => (Math.random() - 0.5) * 0.01; // ~city-block scale jitter
  const res = await fetch(`${BASE_URL}/drivers`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: `Race Driver ${index}`,
      lat: BASE_LAT + jitter(),
      lng: BASE_LNG + jitter(),
    }),
  });
  if (!res.ok) throw new Error(`Failed to register driver ${index}: ${res.status}`);
  const driver = await json<DriverRecord>(res);

  const statusRes = await fetch(`${BASE_URL}/drivers/${driver.id}/status`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ status: "AVAILABLE" }),
  });
  if (!statusRes.ok) throw new Error(`Failed to mark driver ${index} AVAILABLE`);

  return driver;
}

async function requestRide(): Promise<{ rideId: string; offeredDriverIds: string[] }> {
  const res = await fetch(`${BASE_URL}/rides`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      riderId: "race-test-rider",
      pickupLat: BASE_LAT,
      pickupLng: BASE_LNG,
    }),
  });
  if (!res.ok) throw new Error(`Failed to create ride: ${res.status} ${await res.text()}`);
  const body = await json<{ ride: { id: string }; offeredDriverIds: string[] }>(res);
  return { rideId: body.ride.id, offeredDriverIds: body.offeredDriverIds };
}

async function attemptAccept(rideId: string, driverId: string) {
  const start = Date.now();
  const res = await fetch(`${BASE_URL}/rides/${rideId}/accept`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ driverId }),
  });
  const body = await json<Record<string, unknown>>(res);
  return { driverId, status: res.status, body, ms: Date.now() - start };
}

async function main() {
  console.log(`Registering ${DRIVER_COUNT} drivers near (${BASE_LAT}, ${BASE_LNG})...`);
  const drivers: DriverRecord[] = [];
  for (let i = 0; i < DRIVER_COUNT; i++) {
    drivers.push(await registerDriver(i));
  }

  console.log("Requesting ride...");
  const { rideId, offeredDriverIds } = await requestRide();
  console.log(`Ride ${rideId} offered to ${offeredDriverIds.length} drivers:`, offeredDriverIds);

  if (offeredDriverIds.length < 2) {
    console.error(
      "Fewer than 2 drivers were offered this ride -- can't meaningfully prove the race guarantee. " +
        "Try increasing DRIVER_COUNT or check driver registration.",
    );
    process.exit(1);
  }

  console.log(`Firing ${offeredDriverIds.length} concurrent accept requests...`);
  const results = await Promise.all(
    offeredDriverIds.map((driverId) => attemptAccept(rideId, driverId)),
  );

  console.log("\nResults:");
  console.log("driverId".padEnd(40), "httpStatus", "outcome", "ms");
  for (const r of results) {
    const outcome = (r.body as { status?: string }).status ?? "?";
    console.log(r.driverId.padEnd(40), r.status, outcome, r.ms);
  }

  const winners = results.filter((r) => r.status === 200 || r.status === 201);
  const losers = results.filter((r) => r.status === 409);

  console.log(`\nWinners: ${winners.length}  Losers (409): ${losers.length}`);

  if (winners.length !== 1) {
    console.error(
      `FAIL: expected exactly 1 winning acceptance, got ${winners.length}. Race condition present!`,
    );
    process.exit(1);
  }
  if (losers.length !== offeredDriverIds.length - 1) {
    console.error(
      `FAIL: expected ${offeredDriverIds.length - 1} conflicts, got ${losers.length}.`,
    );
    process.exit(1);
  }

  const winnerDriverId = winners[0].driverId;

  // Idempotency check: the winner retrying accept must succeed again, not error.
  const retry = await attemptAccept(rideId, winnerDriverId);
  if (retry.status !== 200 || (retry.body as { idempotent?: boolean }).idempotent !== true) {
    console.error(
      `FAIL: retried accept from the winning driver should be idempotently OK, got`,
      retry.status,
      retry.body,
    );
    process.exit(1);
  }
  console.log(`Idempotency check OK: winner re-accepting returns 200 idempotent=true`);

  const rideRes = await fetch(`${BASE_URL}/rides/${rideId}`);
  const ride = await json<{ status: string; assignedDriverId: string }>(rideRes);
  if (ride.status !== "ASSIGNED" || ride.assignedDriverId !== winnerDriverId) {
    console.error(`FAIL: ride record does not consistently reflect the winning driver`, ride);
    process.exit(1);
  }

  console.log(
    `\nPASS: exactly one driver (${winnerDriverId}) was assigned; ride ${rideId} is consistently ASSIGNED in the DB.`,
  );
}

main().catch((err) => {
  console.error("Verification script errored:", err);
  process.exit(1);
});
