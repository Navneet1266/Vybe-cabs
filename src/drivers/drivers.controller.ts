import {
  Body,
  Controller,
  Get,
  Param,
  ParseFloatPipe,
  Post,
  Query,
} from "@nestjs/common";
import { DriversService } from "./drivers.service";
import { RegisterDriverDto } from "./dto/register-driver.dto";
import { UpdateLocationDto } from "./dto/update-location.dto";
import { UpdateStatusDto } from "./dto/update-status.dto";

@Controller("drivers")
export class DriversController {
  constructor(private readonly driversService: DriversService) {}

  @Post()
  register(@Body() dto: RegisterDriverDto) {
    return this.driversService.register(dto.name, dto.vehicleType, dto.lat, dto.lng);
  }

  @Get("nearby")
  findNearby(
    @Query("lat", ParseFloatPipe) lat: number,
    @Query("lng", ParseFloatPipe) lng: number,
    @Query("radiusKm") radiusKm = "5",
    @Query("limit") limit = "10",
  ) {
    return this.driversService.findNearby(lat, lng, parseFloat(radiusKm), parseInt(limit, 10));
  }

  @Get(":id")
  findOne(@Param("id") id: string) {
    return this.driversService.findById(id);
  }

  @Post(":id/location")
  updateLocation(@Param("id") id: string, @Body() dto: UpdateLocationDto) {
    return this.driversService.updateLocation(id, dto.lat, dto.lng);
  }

  @Post(":id/status")
  updateStatus(@Param("id") id: string, @Body() dto: UpdateStatusDto) {
    return this.driversService.updateStatus(id, dto.status);
  }
}
