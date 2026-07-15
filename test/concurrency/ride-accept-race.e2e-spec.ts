import { INestApplication } from "@nestjs/common";
import { Test, TestingModule } from "@nestjs/testing";
import request from "supertest";
import { AppModule } from "../../src/app.module";

jest.setTimeout(30000);

describe("Ride acceptance race (concurrency guarantee)", () => {
  let app: INestApplication;

  beforeAll(async () => {
    // shorter timeout so the late-accept spec below doesn't need a 15s sleep
    process.env.RIDE_ACCEPT_TIMEOUT_MS = "2000";

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  async function registerAvailableDriver(name: string, lat: number, lng: number) {
    const res = await request(app.getHttpServer())
      .post("/drivers")
      .send({ name, lat, lng })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/drivers/${res.body.id}/status`)
      .send({ status: "AVAILABLE" })
      .expect(201);
    return res.body.id as string;
  }

  async function requestRide(lat: number, lng: number) {
    const res = await request(app.getHttpServer())
      .post("/rides")
      .send({ riderId: "e2e-rider", pickupLat: lat, pickupLng: lng })
      .expect(201);
    return res.body as { ride: { id: string }; offeredDriverIds: string[] };
  }

  // random-ish offset per run so repeated `npm run test:e2e` runs against the same
  // dev database don't pick up leftover drivers from earlier runs at the same spot
  function randomBase(lat: number, lng: number) {
    const jitter = Math.random() * 4 - 2;
    return { lat: lat + jitter, lng: lng + jitter };
  }

  it("assigns exactly one driver when many drivers accept the same ride concurrently", async () => {
    const { lat: baseLat, lng: baseLng } = randomBase(19.076, 72.8777);
    const driverIds: string[] = [];
    for (let i = 0; i < 6; i++) {
      driverIds.push(
        await registerAvailableDriver(
          `Race Driver ${i}`,
          baseLat + i * 0.001,
          baseLng + i * 0.001,
        ),
      );
    }

    const { ride, offeredDriverIds } = await requestRide(baseLat, baseLng);
    expect(offeredDriverIds.length).toBeGreaterThanOrEqual(2);

    const responses = await Promise.all(
      offeredDriverIds.map((driverId) =>
        request(app.getHttpServer())
          .post(`/rides/${ride.id}/accept`)
          .send({ driverId })
          .then((res) => ({ driverId, status: res.status, body: res.body })),
      ),
    );

    const winners = responses.filter((r) => r.status === 200);
    const losers = responses.filter((r) => r.status === 409);

    expect(winners.length).toBe(1);
    expect(losers.length).toBe(offeredDriverIds.length - 1);

    const winnerId = winners[0].driverId;

    // winner retrying should succeed again, not error or double-assign
    const retryRes = await request(app.getHttpServer())
      .post(`/rides/${ride.id}/accept`)
      .send({ driverId: winnerId })
      .expect(200);
    expect(retryRes.body.idempotent).toBe(true);

    // a loser retrying should keep losing, not flip to a different outcome
    const loserId = losers[0].driverId;
    await request(app.getHttpServer())
      .post(`/rides/${ride.id}/accept`)
      .send({ driverId: loserId })
      .expect(409);

    const rideRes = await request(app.getHttpServer()).get(`/rides/${ride.id}`).expect(200);
    expect(rideRes.body.status).toBe("ASSIGNED");
    expect(rideRes.body.assignedDriverId).toBe(winnerId);

    const offersRes = await request(app.getHttpServer())
      .get(`/rides/${ride.id}/offers`)
      .expect(200);
    const acceptedOffers = offersRes.body.filter((o: { status: string }) => o.status === "ACCEPTED");
    expect(acceptedOffers).toHaveLength(1);
    expect(acceptedOffers[0].driverId).toBe(winnerId);
  });

  it("rejects a driver accepting just after the round timed out, without double-assigning", async () => {
    const { lat: baseLat, lng: baseLng } = randomBase(28.6139, 77.209);
    const driverIds = [
      await registerAvailableDriver("Timeout Driver 0", baseLat, baseLng),
      await registerAvailableDriver("Timeout Driver 1", baseLat + 0.001, baseLng + 0.001),
      await registerAvailableDriver("Timeout Driver 2", baseLat - 0.001, baseLng - 0.001),
    ];

    const { ride, offeredDriverIds } = await requestRide(baseLat, baseLng);
    expect(offeredDriverIds.sort()).toEqual([...driverIds].sort());

    // wait past RIDE_ACCEPT_TIMEOUT_MS (2000ms) plus some slack for the job to fire
    await new Promise((resolve) => setTimeout(resolve, 3500));

    const lateAccept = await request(app.getHttpServer())
      .post(`/rides/${ride.id}/accept`)
      .send({ driverId: offeredDriverIds[0] })
      .expect(409);
    expect(["CLOSED", "NOT_OFFERED"]).toContain(lateAccept.body.status);

    const rideRes = await request(app.getHttpServer()).get(`/rides/${ride.id}`).expect(200);
    // all 3 drivers were already offered in round 1 and get excluded from round 2,
    // so there's nobody left and the ride should land in a terminal unassigned state
    expect(rideRes.body.status).not.toBe("ASSIGNED");
    expect(["TIMEOUT", "NO_DRIVERS_AVAILABLE"]).toContain(rideRes.body.status);
  });
});
