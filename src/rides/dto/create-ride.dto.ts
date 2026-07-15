import { IsLatitude, IsLongitude, IsString, MinLength } from "class-validator";

export class CreateRideDto {
  @IsString()
  @MinLength(1)
  riderId: string;

  @IsLatitude()
  pickupLat: number;

  @IsLongitude()
  pickupLng: number;
}
