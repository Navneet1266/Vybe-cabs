import { Injectable, NotFoundException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { Driver, DriverStatus } from "../database/entities/driver.entity";
import { RedisService } from "../redis/redis.service";

@Injectable()
export class DriversService {
  constructor(
    @InjectRepository(Driver) private readonly driverRepo: Repository<Driver>,
    private readonly redis: RedisService,
  ) {}

  async register(name: string, vehicleType: string | undefined, lat?: number, lng?: number) {
    const driver = this.driverRepo.create({
      name,
      vehicleType: vehicleType ?? "sedan",
      status: DriverStatus.OFFLINE,
      currentLat: lat ?? null,
      currentLng: lng ?? null,
    });
    await this.driverRepo.save(driver);
    await this.redis.setDriverStatus(driver.id, driver.status);
    if (lat !== undefined && lng !== undefined) {
      await this.redis.upsertDriverLocation(driver.id, lat, lng);
    }
    return driver;
  }

  async findById(driverId: string): Promise<Driver> {
    const driver = await this.driverRepo.findOne({ where: { id: driverId } });
    if (!driver) throw new NotFoundException(`Driver ${driverId} not found`);
    return driver;
  }

  async updateLocation(driverId: string, lat: number, lng: number): Promise<Driver> {
    const driver = await this.findById(driverId);
    driver.currentLat = lat;
    driver.currentLng = lng;
    await this.driverRepo.save(driver);
    // Redis GEO is the source of truth for proximity search, keep it in sync
    await this.redis.upsertDriverLocation(driverId, lat, lng);
    return driver;
  }

  async updateStatus(driverId: string, status: DriverStatus): Promise<Driver> {
    const driver = await this.findById(driverId);
    driver.status = status;
    await this.driverRepo.save(driver);
    if (status === DriverStatus.OFFLINE) {
      await this.redis.removeDriverLocation(driverId);
    }
    await this.redis.setDriverStatus(driverId, status);
    return driver;
  }

  async findNearby(lat: number, lng: number, radiusKm: number, limit: number) {
    const candidates = await this.redis.findNearbyAvailableDrivers(lat, lng, radiusKm, limit);
    if (candidates.length === 0) return [];
    const ids = candidates.map((c) => c.driverId);
    const rows = await this.driverRepo
      .createQueryBuilder("d")
      .where("d.id IN (:...ids)", { ids })
      .getMany();
    const byId = new Map(rows.map((d) => [d.id, d]));
    return candidates
      .filter((c) => byId.has(c.driverId))
      .map((c) => ({ ...byId.get(c.driverId), distanceKm: c.distanceKm }));
  }
}
