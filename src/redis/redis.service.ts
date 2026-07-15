import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import Redis from "ioredis";
import * as fs from "fs";
import * as path from "path";
import { AppConfig } from "../config/configuration";
import {
  DRIVERS_GEO_KEY,
  DRIVERS_STATUS_KEY,
  rideAssignedKey,
  rideOfferKey,
  rideStatusKey,
} from "./redis.keys";

export type AcceptResultCode = "WON" | "OK_IDEMPOTENT" | "LOST" | "CLOSED" | "NOT_OFFERED";

interface RedisCustomCommands {
  acceptRide(
    statusKey: string,
    assignedKey: string,
    offerKey: string,
    driverId: string,
  ): Promise<[AcceptResultCode, string]>;
  compareAndSet(statusKey: string, expected: string, next: string): Promise<number>;
}

type ExtendedRedis = Redis & RedisCustomCommands;

export interface GeoCandidate {
  driverId: string;
  distanceKm: number;
}

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  public readonly client: ExtendedRedis;

  constructor(private readonly config: ConfigService<AppConfig, true>) {
    const redisConfig = this.config.get("redis", { infer: true });
    this.client = new Redis({
      host: redisConfig.host,
      port: redisConfig.port,
      maxRetriesPerRequest: null,
    }) as ExtendedRedis;
  }

  onModuleInit() {
    this.client.defineCommand("acceptRide", {
      numberOfKeys: 3,
      lua: this.loadScript("accept-ride.lua"),
    });
    this.client.defineCommand("compareAndSet", {
      numberOfKeys: 1,
      lua: this.loadScript("compare-and-set.lua"),
    });
  }

  async onModuleDestroy() {
    await this.client.quit();
  }

  private loadScript(fileName: string): string {
    // dist build copies src/redis/scripts/*.lua alongside compiled JS (see nest-cli.json assets)
    const candidates = [
      path.join(__dirname, "scripts", fileName),
      path.join(process.cwd(), "src", "redis", "scripts", fileName),
    ];
    const found = candidates.find((p) => fs.existsSync(p));
    if (!found) {
      throw new Error(`Lua script not found: ${fileName} (looked in ${candidates.join(", ")})`);
    }
    return fs.readFileSync(found, "utf8");
  }

  // ---- Driver geo/status ----

  async upsertDriverLocation(driverId: string, lat: number, lng: number): Promise<void> {
    await this.client.geoadd(DRIVERS_GEO_KEY, lng, lat, driverId);
  }

  async removeDriverLocation(driverId: string): Promise<void> {
    await this.client.zrem(DRIVERS_GEO_KEY, driverId);
  }

  async setDriverStatus(driverId: string, status: string): Promise<void> {
    await this.client.hset(DRIVERS_STATUS_KEY, driverId, status);
  }

  async getDriverStatuses(driverIds: string[]): Promise<Record<string, string>> {
    if (driverIds.length === 0) return {};
    const values = await this.client.hmget(DRIVERS_STATUS_KEY, ...driverIds);
    const result: Record<string, string> = {};
    driverIds.forEach((id, idx) => {
      result[id] = values[idx] ?? "OFFLINE";
    });
    return result;
  }

  /** Nearest drivers to a point, filtered to AVAILABLE status, sorted by distance. */
  async findNearbyAvailableDrivers(
    lat: number,
    lng: number,
    radiusKm: number,
    limit: number,
    excludeDriverIds: string[] = [],
  ): Promise<GeoCandidate[]> {
    // fetch a generous candidate pool since we filter by status client-side afterwards
    const raw = (await this.client.geosearch(
      DRIVERS_GEO_KEY,
      "FROMLONLAT",
      lng,
      lat,
      "BYRADIUS",
      radiusKm,
      "km",
      "ASC",
      "COUNT",
      Math.max(limit * 4, 20),
      "WITHCOORD",
      "WITHDIST",
    )) as unknown as [string, string, [string, string]][];

    const excluded = new Set(excludeDriverIds);
    const candidateIds = raw.map((r) => r[0]).filter((id) => !excluded.has(id));
    const statuses = await this.getDriverStatuses(candidateIds);

    const result: GeoCandidate[] = [];
    for (const [driverId, distance] of raw) {
      if (excluded.has(driverId)) continue;
      if (statuses[driverId] !== "AVAILABLE") continue;
      result.push({ driverId, distanceKm: parseFloat(distance) });
      if (result.length >= limit) break;
    }
    return result;
  }

  // ---- Ride allocation state ----

  async startRound(rideId: string, driverIds: string[], timeoutMs: number): Promise<void> {
    const pipeline = this.client.pipeline();
    pipeline.set(rideStatusKey(rideId), "SEARCHING");
    for (const driverId of driverIds) {
      pipeline.set(rideOfferKey(rideId, driverId), "1", "PX", timeoutMs);
    }
    await pipeline.exec();
  }

  async setRideStatus(rideId: string, status: string): Promise<void> {
    await this.client.set(rideStatusKey(rideId), status);
  }

  async getRideStatus(rideId: string): Promise<string | null> {
    return this.client.get(rideStatusKey(rideId));
  }

  async getAssignedDriver(rideId: string): Promise<string | null> {
    return this.client.get(rideAssignedKey(rideId));
  }

  async acceptRide(rideId: string, driverId: string): Promise<AcceptResultCode> {
    const [code] = await this.client.acceptRide(
      rideStatusKey(rideId),
      rideAssignedKey(rideId),
      rideOfferKey(rideId, driverId),
      driverId,
    );
    return code;
  }

  /** Atomically transitions status away from SEARCHING; returns true if this call performed the transition. */
  async closeRoundIfStillSearching(rideId: string, nextStatus: string): Promise<boolean> {
    const result = await this.client.compareAndSet(rideStatusKey(rideId), "SEARCHING", nextStatus);
    return result === 1;
  }

  async expireOffer(rideId: string, driverId: string): Promise<void> {
    await this.client.del(rideOfferKey(rideId, driverId));
  }
}
