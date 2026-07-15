import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { BullModule } from "@nestjs/bullmq";
import { Ride } from "../database/entities/ride.entity";
import { RideOffer } from "../database/entities/ride-offer.entity";
import { Driver } from "../database/entities/driver.entity";
import { NotificationsModule } from "../notifications/notifications.module";
import { RidesController } from "./rides.controller";
import { RidesService } from "./rides.service";
import { RideAllocationService } from "./ride-allocation.service";
import { RideAllocationProcessor } from "./ride-allocation.processor";
import { RIDE_ROUNDS_QUEUE } from "./rides.constants";

@Module({
  imports: [
    TypeOrmModule.forFeature([Ride, RideOffer, Driver]),
    BullModule.registerQueue({ name: RIDE_ROUNDS_QUEUE }),
    NotificationsModule,
  ],
  controllers: [RidesController],
  providers: [RidesService, RideAllocationService, RideAllocationProcessor],
  exports: [RidesService, RideAllocationService],
})
export class RidesModule {}
