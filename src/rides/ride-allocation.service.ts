import { Injectable, Logger } from "@nestjs/common";
import { InjectQueue } from "@nestjs/bullmq";
import { Queue } from "bullmq";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { ConfigService } from "@nestjs/config";
import { Ride, RideStatus } from "../database/entities/ride.entity";
import { RideOffer, RideOfferStatus } from "../database/entities/ride-offer.entity";
import { Driver, DriverStatus } from "../database/entities/driver.entity";
import { RedisService } from "../redis/redis.service";
import { NotificationsService } from "../notifications/notifications.service";
import { AppConfig } from "../config/configuration";
import { ROUND_TIMEOUT_JOB, RIDE_ROUNDS_QUEUE, roundTimeoutJobId } from "./rides.constants";

export interface RoundStartResult {
  ride: Ride;
  offeredDriverIds: string[];
}

export type AcceptOutcome =
  | { outcome: "ASSIGNED"; driverId: string; idempotent: boolean }
  | { outcome: "LOST"; assignedDriverId: string | null }
  | { outcome: "CLOSED"; assignedDriverId: string | null }
  | { outcome: "NOT_OFFERED" };

@Injectable()
export class RideAllocationService {
  private readonly logger = new Logger(RideAllocationService.name);

  constructor(
    @InjectRepository(Ride) private readonly rideRepo: Repository<Ride>,
    @InjectRepository(RideOffer) private readonly offerRepo: Repository<RideOffer>,
    @InjectRepository(Driver) private readonly driverRepo: Repository<Driver>,
    private readonly redis: RedisService,
    private readonly notifications: NotificationsService,
    private readonly config: ConfigService<AppConfig, true>,
    @InjectQueue(RIDE_ROUNDS_QUEUE) private readonly roundsQueue: Queue,
  ) {}

  private get rideConfig() {
    return this.config.get("ride", { infer: true });
  }

  /** Round 1 runs synchronously as part of ride creation. */
  async startAllocation(ride: Ride): Promise<RoundStartResult> {
    return this.runRound(ride, 1, []);
  }

  /** Invoked by the BullMQ processor when a round's accept-timeout elapses. */
  async handleRoundTimeout(rideId: string, round: number): Promise<void> {
    // claim the right to decide what happens next; if this fails the ride's already resolved
    const claimed = await this.redis.closeRoundIfStillSearching(rideId, "ADVANCING");
    if (!claimed) {
      this.logger.debug(`Round ${round} timeout for ride ${rideId} ignored (already resolved)`);
      return;
    }

    const ride = await this.rideRepo.findOne({ where: { id: rideId } });
    if (!ride) return;

    // Redis offer keys already self-expire via TTL, this just mirrors it in Postgres
    const pendingOffers = await this.offerRepo.find({
      where: { rideId, round, status: RideOfferStatus.OFFERED },
    });
    for (const offer of pendingOffers) {
      offer.status = RideOfferStatus.EXPIRED;
      offer.respondedAt = new Date();
    }
    if (pendingOffers.length > 0) await this.offerRepo.save(pendingOffers);
    await Promise.all(
      pendingOffers.map((o) =>
        this.notifications.notifyOfferClosed(rideId, o.driverId, "round_timeout"),
      ),
    );

    const previouslyOffered = (
      await this.offerRepo.find({ where: { rideId }, select: ["driverId"] })
    ).map((o) => o.driverId);

    const nextRound = round + 1;
    if (nextRound > this.rideConfig.maxRounds) {
      await this.finalizeRide(ride, RideStatus.TIMEOUT);
      return;
    }

    await this.runRound(ride, nextRound, previouslyOffered);
  }

  private async runRound(
    ride: Ride,
    round: number,
    excludeDriverIds: string[],
  ): Promise<RoundStartResult> {
    const cfg = this.rideConfig;
    const radiusKm = cfg.initialRadiusKm + cfg.radiusStepKm * (round - 1);

    const candidates = await this.redis.findNearbyAvailableDrivers(
      ride.pickupLat,
      ride.pickupLng,
      radiusKm,
      cfg.candidatesPerRound,
      excludeDriverIds,
    );

    if (candidates.length === 0) {
      const terminalStatus =
        round === 1 ? RideStatus.NO_DRIVERS_AVAILABLE : RideStatus.TIMEOUT;
      await this.finalizeRide(ride, terminalStatus);
      return { ride, offeredDriverIds: [] };
    }

    const driverIds = candidates.map((c) => c.driverId);

    // Redis first -- accept() becomes valid for these drivers the moment this line runs
    await this.redis.startRound(ride.id, driverIds, cfg.acceptTimeoutMs);

    ride.status = RideStatus.SEARCHING;
    ride.round = round;
    await this.rideRepo.save(ride);

    const offers = driverIds.map((driverId) =>
      this.offerRepo.create({ rideId: ride.id, driverId, round, status: RideOfferStatus.OFFERED }),
    );
    await this.offerRepo.save(offers);

    await Promise.all(
      driverIds.map((driverId) =>
        this.notifications.notifyOffer(ride.id, driverId, {
          rideId: ride.id,
          round,
          pickupLat: ride.pickupLat,
          pickupLng: ride.pickupLng,
          expiresInMs: cfg.acceptTimeoutMs,
        }),
      ),
    );

    await this.roundsQueue.add(
      ROUND_TIMEOUT_JOB,
      { rideId: ride.id, round },
      { jobId: roundTimeoutJobId(ride.id, round), delay: cfg.acceptTimeoutMs },
    );

    return { ride, offeredDriverIds: driverIds };
  }

  async accept(rideId: string, driverId: string): Promise<AcceptOutcome> {
    const code = await this.redis.acceptRide(rideId, driverId);

    if (code === "NOT_OFFERED") {
      return { outcome: "NOT_OFFERED" };
    }

    if (code === "LOST") {
      const assignedDriverId = await this.redis.getAssignedDriver(rideId);
      return { outcome: "LOST", assignedDriverId };
    }

    if (code === "CLOSED") {
      const assignedDriverId = await this.redis.getAssignedDriver(rideId);
      return { outcome: "CLOSED", assignedDriverId };
    }

    // WON or OK_IDEMPOTENT -- only persist on the actual win, not on the retry
    const idempotent = code === "OK_IDEMPOTENT";
    if (!idempotent) {
      await this.persistAssignment(rideId, driverId);
    }
    return { outcome: "ASSIGNED", driverId, idempotent };
  }

  private async persistAssignment(rideId: string, driverId: string): Promise<void> {
    const ride = await this.rideRepo.findOne({ where: { id: rideId } });
    if (!ride) return;

    ride.status = RideStatus.ASSIGNED;
    ride.assignedDriverId = driverId;
    await this.rideRepo.save(ride);

    const offer = await this.offerRepo.findOne({
      where: { rideId, driverId, round: ride.round },
    });
    if (offer) {
      offer.status = RideOfferStatus.ACCEPTED;
      offer.respondedAt = new Date();
      await this.offerRepo.save(offer);
    }

    await this.driverRepo.update({ id: driverId }, { status: DriverStatus.BUSY });
    await this.redis.setDriverStatus(driverId, DriverStatus.BUSY);

    const losers = await this.offerRepo.find({
      where: { rideId, round: ride.round, status: RideOfferStatus.OFFERED },
    });
    for (const offer of losers) {
      offer.status = RideOfferStatus.EXPIRED;
      offer.respondedAt = new Date();
    }
    if (losers.length > 0) await this.offerRepo.save(losers);

    await this.notifications.notifyAssigned(rideId, driverId);
    await Promise.all(
      losers.map((o) => this.notifications.notifyOfferClosed(rideId, o.driverId, "ride_assigned")),
    );

    // best-effort cleanup, not required for correctness (the processor no-ops via CAS anyway)
    const job = await this.roundsQueue.getJob(roundTimeoutJobId(rideId, ride.round));
    if (job) await job.remove().catch(() => undefined);
  }

  async reject(rideId: string, driverId: string): Promise<{ acknowledged: boolean }> {
    const status = await this.redis.getRideStatus(rideId);
    if (status !== "SEARCHING") {
      return { acknowledged: true };
    }
    await this.redis.expireOffer(rideId, driverId);

    const ride = await this.rideRepo.findOne({ where: { id: rideId } });
    if (ride) {
      const offer = await this.offerRepo.findOne({
        where: { rideId, driverId, round: ride.round, status: RideOfferStatus.OFFERED },
      });
      if (offer) {
        offer.status = RideOfferStatus.REJECTED;
        offer.respondedAt = new Date();
        await this.offerRepo.save(offer);
      }
    }
    return { acknowledged: true };
  }

  private async finalizeRide(ride: Ride, status: RideStatus): Promise<void> {
    ride.status = status;
    await this.rideRepo.save(ride);
    await this.redis.setRideStatus(ride.id, status);
  }
}
