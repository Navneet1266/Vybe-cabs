import { Body, ConflictException, Controller, Get, HttpCode, Param, Post } from "@nestjs/common";
import { RidesService } from "./rides.service";
import { RideAllocationService } from "./ride-allocation.service";
import { NotificationsService } from "../notifications/notifications.service";
import { CreateRideDto } from "./dto/create-ride.dto";
import { DriverActionDto } from "./dto/driver-action.dto";

@Controller("rides")
export class RidesController {
  constructor(
    private readonly ridesService: RidesService,
    private readonly allocationService: RideAllocationService,
    private readonly notifications: NotificationsService,
  ) {}

  @Post()
  async create(@Body() dto: CreateRideDto) {
    const { ride, offeredDriverIds } = await this.ridesService.createRide(
      dto.riderId,
      dto.pickupLat,
      dto.pickupLng,
    );
    return { ride, offeredDriverIds };
  }

  @Get(":id")
  findOne(@Param("id") id: string) {
    return this.ridesService.findById(id);
  }

  @Get(":id/offers")
  findOffers(@Param("id") id: string) {
    return this.ridesService.findOffers(id);
  }

  @Get(":id/notifications")
  findNotifications(@Param("id") id: string) {
    return this.notifications.getLogForRide(id);
  }

  @Post(":id/accept")
  @HttpCode(200)
  async accept(@Param("id") id: string, @Body() dto: DriverActionDto) {
    const outcome = await this.allocationService.accept(id, dto.driverId);

    switch (outcome.outcome) {
      case "ASSIGNED":
        return { status: "ASSIGNED", driverId: outcome.driverId, idempotent: outcome.idempotent };
      case "LOST":
        throw new ConflictException({
          status: "LOST",
          message: "Another driver was already assigned to this ride",
          assignedDriverId: outcome.assignedDriverId,
        });
      case "CLOSED":
        throw new ConflictException({
          status: "CLOSED",
          message: "This ride's offer round is no longer open (timed out or already resolved)",
          assignedDriverId: outcome.assignedDriverId,
        });
      case "NOT_OFFERED":
        throw new ConflictException({
          status: "NOT_OFFERED",
          message: "This driver was not offered this ride (wrong driver, or the offer expired)",
        });
    }
  }

  @Post(":id/reject")
  @HttpCode(200)
  reject(@Param("id") id: string, @Body() dto: DriverActionDto) {
    return this.allocationService.reject(id, dto.driverId);
  }
}
