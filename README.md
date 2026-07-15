# Vybe Cabs — Driver Allocation Service

NestJS + PostgreSQL + Redis service for the core ride-hailing matching problem: find
nearby drivers, offer a ride to several of them at once, and make sure exactly one of
them ends up assigned — even when they all hit "accept" at the same moment, or when
nobody responds in time.

## Contents
- [Architecture](#architecture)
- [Ride state machine](#ride-state-machine)
- [How the race is actually prevented](#how-the-race-is-actually-prevented)
- [Timeout & retry](#timeout--retry)
- [Idempotency](#idempotency)
- [Notifications](#notifications)
- [Setup](#setup)
- [API / curl examples](#api--curl-examples)
- [Proving the concurrency guarantee](#proving-the-concurrency-guarantee)
- [Data model](#data-model)
- [Trade-offs / things I'd do differently for prod](#trade-offs--things-id-do-differently-for-prod)

## Architecture

```mermaid
sequenceDiagram
    participant Rider
    participant API as NestJS API
    participant Redis
    participant PG as PostgreSQL
    participant D1 as Driver 1
    participant D2 as Driver 2
    participant D3 as Driver 3

    Rider->>API: POST /rides (pickup lat/lng)
    API->>PG: insert Ride (REQUESTED)
    API->>Redis: GEOSEARCH drivers:geo (nearest AVAILABLE)
    Redis-->>API: [D1, D2, D3]
    API->>Redis: SET ride:{id}:status SEARCHING
    API->>Redis: SET ride:{id}:offer:{driverId} (TTL = accept timeout), one per driver
    API->>PG: insert RideOffer rows (OFFERED) + Ride.round=1
    API-->>D1: WebSocket emit ride:offer (+ notification_log row)
    API-->>D2: WebSocket emit ride:offer (+ notification_log row)
    API-->>D3: WebSocket emit ride:offer (+ notification_log row)
    API->>Redis: schedule delayed BullMQ job round-timeout
    API-->>Rider: 201 { ride, offeredDriverIds }

    par concurrent accepts
        D1->>API: POST /rides/:id/accept
        D2->>API: POST /rides/:id/accept
        D3->>API: POST /rides/:id/accept
    end
    API->>Redis: EVAL accept-ride.lua (atomic, per driver)
    Note over Redis: only ONE SET NX on ride:{id}:assigned can succeed
    Redis-->>API: WON (D2) / LOST (D1, D3)
    API->>PG: Ride.status=ASSIGNED, assignedDriverId=D2, offers ACCEPTED/EXPIRED
    API-->>D2: 200 { status: ASSIGNED }
    API-->>D1: 409 { status: LOST }
    API-->>D3: 409 { status: LOST }
    API-->>D1: WebSocket ride:offer_closed
    API-->>D3: WebSocket ride:offer_closed
```

If nobody accepts in time, a BullMQ delayed job fires, closes the round, and — if there
are still drivers within radius — opens a new round with a wider search, skipping
everyone already offered the ride. Details in [Timeout & retry](#timeout--retry).

## Ride state machine

```mermaid
stateDiagram-v2
    [*] --> REQUESTED
    REQUESTED --> SEARCHING: round 1 geo-search finds candidates
    REQUESTED --> NO_DRIVERS_AVAILABLE: round 1 geo-search finds nobody
    SEARCHING --> ASSIGNED: a driver wins the accept race
    SEARCHING --> SEARCHING: round timeout, next round finds new candidates
    SEARCHING --> TIMEOUT: round timeout, max rounds exhausted
    SEARCHING --> TIMEOUT: round timeout, no more candidates left
    ASSIGNED --> [*]
    TIMEOUT --> [*]
    NO_DRIVERS_AVAILABLE --> [*]
```

| State | Meaning |
|---|---|
| `REQUESTED` | Ride row created, allocation not yet attempted |
| `SEARCHING` | A round is open, offers are live and waiting on a driver to accept |
| `ASSIGNED` | Exactly one driver accepted; terminal |
| `TIMEOUT` | Ran out of rounds (`RIDE_MAX_ROUNDS`) with nobody accepting; terminal |
| `NO_DRIVERS_AVAILABLE` | The very first geo-search came back empty; terminal |

There's also a `CANCELLED` value on the `Ride` status enum for later — nothing transitions
into it yet, it's just there so adding rider-initiated cancellation later doesn't need a
migration.

## How the race is actually prevented

Redis is the source of truth for who wins a ride, not Postgres. Per ride:

- `ride:{id}:status` — `SEARCHING` / `ASSIGNED` / `TIMEOUT` / `NO_DRIVERS_AVAILABLE` / `ADVANCING`
- `ride:{id}:assigned` — the winning driver's id, written exactly once
- `ride:{id}:offer:{driverId}` — exists only while this driver's offer for the *current*
  round is live, TTL'd to the accept timeout so stale offers just disappear on their own

Accepting a ride runs one Lua script — [`accept-ride.lua`](src/redis/scripts/accept-ride.lua) —
in a single round trip. Redis runs scripts one at a time regardless of how many clients
call in concurrently, so this is where the actual arbitration happens:

1. If status isn't `SEARCHING`, the ride's already resolved. If the caller is the driver
   who already won, that's just a retry — return success again. Otherwise, `CLOSED`.
2. If this driver doesn't have a live offer key for the current round, `NOT_OFFERED`
   (wrong driver, or their window already expired).
3. `SET ride:{id}:assigned {driverId} NX` — the actual arbiter. Only the first caller to
   reach Redis can set a key that doesn't exist yet; everyone else's `NX` fails. Losers
   read back who actually won and get `LOST`.
4. Whoever's `SET NX` succeeded flips status to `ASSIGNED` and gets `WON`.

Postgres gets updated *after* Redis has already decided the outcome — Redis owns the
race, Postgres is just the durable record of it. There's also a partial unique index on
`ride_offers` (`WHERE status = 'ACCEPTED'`, one per ride) as a second line of defense in
case a bug somewhere in the app layer ever tried to write two accepted offers.

The reason a naive "read status in the app, then write" approach doesn't work is the
classic check-then-act gap — two requests can both read `SEARCHING` before either one
writes `ASSIGNED`. Doing the read and the write inside one Lua script removes that gap
entirely rather than trying to paper over it with retries.

## Timeout & retry

Round timeouts are BullMQ delayed jobs, not `setTimeout` — they're backed by Redis so
they survive a process restart, and each job's id is derived from `(rideId, round)` so a
round can't accidentally get scheduled twice.

When a round times out ([`ride-allocation.processor.ts`](src/rides/ride-allocation.processor.ts)):

1. It runs [`compare-and-set.lua`](src/redis/scripts/compare-and-set.lua) to flip status
   from `SEARCHING` to `ADVANCING`, but only if it's still `SEARCHING`. This is the same
   compare-and-set idea as the accept path, and it's what handles a driver accepting
   right as the timeout fires:
   - if the accept got to Redis first, status is already `ASSIGNED` and this CAS just
     fails — the timeout handler sees it lost and backs off
   - if the timeout handler's CAS wins first, status becomes `ADVANCING`, so any accept
     landing microseconds later sees `status != SEARCHING` and correctly gets `CLOSED`
   - whichever write actually reaches Redis first decides the outcome, there's no window
     where both sides think they won
2. Once it owns that transition, it marks the round's still-pending offers `EXPIRED` in
   Postgres and notifies those drivers.
3. It works out the next round: radius grows by `RIDE_RADIUS_STEP_KM`, and every driver
   who's already been offered this ride (in any round so far) is excluded.
4. If there are candidates left and we haven't hit `RIDE_MAX_ROUNDS`, it opens a new
   round — new offer keys, a new delayed job, status back to `SEARCHING`.
5. Otherwise the ride goes to `TIMEOUT`.

## Idempotency

A driver's `accept` call is safe to retry per `(rideId, driverId)`, with no client-side
idempotency key or dedupe table needed:

- If the winner retries (flaky network, a client-side retry, a double tap), the Lua
  script recognizes it's already the assigned driver and returns the same success again
  without touching anything a second time — no duplicate offer rows, notifications, or
  driver-status writes.
- If a loser retries, they keep losing (`LOST` or `CLOSED` depending on timing) — the
  outcome never flips.
- `POST /rides/:id/reject` is the same story: rejecting a ride that's already resolved is
  just a no-op `{ acknowledged: true }`, not an error.

## Notifications

Drivers connect over Socket.IO (`/notifications?driverId=...`) and get put in a room
keyed by their id. Offers, closures, and assignments go out in real time as
`ride:offer` / `ride:offer_closed` / `ride:assigned` events — this felt like the closest
match to how an actual driver app would get pinged.

Every one of those events also gets written to a `notification_log` table
(`GET /rides/:id/notifications`), regardless of whether a socket was actually connected —
`deliveredViaSocket` records whether it was. Mostly this was for my own sanity while
testing: I didn't want to have to keep a socket client open just to check whether a
driver got offered a ride, so now it's just a REST call either way.

## Setup

### 1. Start Postgres + Redis

```bash
docker-compose up -d
```

Brings up `postgres:16-alpine` on `5432` (db `vybe_cabs`, user/pass `vybe`/`vybe`) and
`redis:7-alpine` on `6379`. Plain Redis image — `GEO*` commands are core Redis, no extra
modules needed.

### 2. Configure env

```bash
cp .env.example .env
```

The defaults line up with the docker-compose ports, so this works as-is.

### 3. Install and run

```bash
npm install
npm run start:dev
```

TypeORM creates the schema on boot via `synchronize` (see the trade-offs section below).
Listens on `http://localhost:3000`.

### 4. Run tests

```bash
npm run test:e2e            # includes the concurrency race spec, against real Postgres+Redis
npm run verify:concurrency  # standalone script, against a running `npm run start:dev` instance
```

## API / curl examples

Also in [`postman/Vybe-Cabs.postman_collection.json`](postman/Vybe-Cabs.postman_collection.json)
if you'd rather import a collection.

**Register a driver** (starts `OFFLINE`; `lat`/`lng` optional at registration)
```bash
curl -s -X POST http://localhost:3000/drivers \
  -H "content-type: application/json" \
  -d '{"name":"Asha","lat":12.9716,"lng":77.5946}'
```

**Mark a driver AVAILABLE** (needed before they can be matched)
```bash
curl -s -X POST http://localhost:3000/drivers/<driverId>/status \
  -H "content-type: application/json" \
  -d '{"status":"AVAILABLE"}'
```

**Update a driver's live location** (picked up by the next geo-search immediately)
```bash
curl -s -X POST http://localhost:3000/drivers/<driverId>/location \
  -H "content-type: application/json" \
  -d '{"lat":12.9720,"lng":77.5950}'
```

**Find nearby available drivers directly** (handy for debugging)
```bash
curl -s "http://localhost:3000/drivers/nearby?lat=12.9716&lng=77.5946&radiusKm=5&limit=10"
```

**Request a ride** (round 1 runs synchronously, response tells you who got offered)
```bash
curl -s -X POST http://localhost:3000/rides \
  -H "content-type: application/json" \
  -d '{"riderId":"rider-1","pickupLat":12.9716,"pickupLng":77.5946}'
```

**Driver accepts**
```bash
curl -s -X POST http://localhost:3000/rides/<rideId>/accept \
  -H "content-type: application/json" \
  -d '{"driverId":"<driverId>"}'
# 200 { status: "ASSIGNED", driverId, idempotent } on success
# 409 { status: "LOST" | "CLOSED" | "NOT_OFFERED", ... } otherwise
```

**Driver declines** (frees them up without waiting out the round timeout)
```bash
curl -s -X POST http://localhost:3000/rides/<rideId>/reject \
  -H "content-type: application/json" \
  -d '{"driverId":"<driverId>"}'
```

**Ride status / audit trail**
```bash
curl -s http://localhost:3000/rides/<rideId>
curl -s http://localhost:3000/rides/<rideId>/offers
curl -s http://localhost:3000/rides/<rideId>/notifications
```

## Proving the concurrency guarantee

Two ways to see this actually hold, not just take my word for it:

1. **`npm run test:e2e`** — [`test/concurrency/ride-accept-race.e2e-spec.ts`](test/concurrency/ride-accept-race.e2e-spec.ts)
   boots the real app against real Postgres/Redis, registers several drivers, requests a
   ride, fires `Promise.all` of concurrent accepts from every offered driver, and checks
   exactly one comes back `200` and the rest `409` — plus DB assertions (one `ACCEPTED`
   offer, `Ride.assignedDriverId` matches the winner), an idempotency check, and a second
   spec covering a driver accepting right after the round times out.
2. **`npm run verify:concurrency`** — [`scripts/verify-concurrency.ts`](scripts/verify-concurrency.ts)
   is a plain script (no Jest) that runs the same race over HTTP against a live
   `npm run start:dev` instance, prints a results table, and exits non-zero if more than
   one driver won.

```bash
docker-compose up -d
npm install
npm run start:dev &        # or a separate terminal
npm run verify:concurrency
```

Ends with something like:
```
PASS: exactly one driver (...) was assigned; ride ... is consistently ASSIGNED in the DB.
```

## Data model

- **`drivers`** — profile plus last-known status/location; Redis (`drivers:geo` /
  `drivers:status`) is what's actually queried, this is a persisted mirror
- **`rides`** — lifecycle state, current round, assigned driver
- **`ride_offers`** — one row per (ride, driver, round) offer, unique on
  `(ride_id, driver_id, round)`, plus the partial-unique `ACCEPTED` guard mentioned above
- **`notification_log`** — every offer/closure/assignment notification, plus whether it
  actually went out over a live socket

## Trade-offs / things I'd do differently for prod

- **`synchronize: true`** instead of migrations. Fine for getting this running quickly,
  but the first thing I'd change before this touched real data.
- **`reject` doesn't trigger an early re-dispatch** — declining just frees that one
  driver's offer, the round still runs to its full timeout before retrying. Wouldn't be
  hard to make it advance early once everyone offered has responded, just didn't get to it.
- **The Postgres write happens after the Redis decision, with no outbox/saga around it.**
  If that write failed right after Redis picked a winner, the two stores could briefly
  disagree. Redis is still correct about who won the race; a production version of this
  would want a reconciliation pass to keep Postgres in sync if that write ever fails.
