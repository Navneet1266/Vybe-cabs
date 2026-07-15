import { Injectable, NotFoundException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { Ride, RideStatus } from "../database/entities/ride.entity";
import { RideOffer } from "../database/entities/ride-offer.entity";
import { RideAllocationService } from "./ride-allocation.service";

@Injectable()
export class RidesService {
  constructor(
    @InjectRepository(Ride) private readonly rideRepo: Repository<Ride>,
    @InjectRepository(RideOffer) private readonly offerRepo: Repository<RideOffer>,
    private readonly allocationService: RideAllocationService,
  ) {}

  async createRide(riderId: string, pickupLat: number, pickupLng: number) {
    let ride = this.rideRepo.create({
      riderId,
      pickupLat,
      pickupLng,
      status: RideStatus.REQUESTED,
      round: 0,
    });
    ride = await this.rideRepo.save(ride);

    const { ride: updatedRide, offeredDriverIds } =
      await this.allocationService.startAllocation(ride);

    return { ride: updatedRide, offeredDriverIds };
  }

  async findById(rideId: string): Promise<Ride> {
    const ride = await this.rideRepo.findOne({ where: { id: rideId } });
    if (!ride) throw new NotFoundException(`Ride ${rideId} not found`);
    return ride;
  }

  async findOffers(rideId: string): Promise<RideOffer[]> {
    return this.offerRepo.find({ where: { rideId }, order: { round: "ASC", offeredAt: "ASC" } });
  }
}
