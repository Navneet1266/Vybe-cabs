import { IsLatitude, IsLongitude, IsOptional, IsString, MinLength } from "class-validator";

export class RegisterDriverDto {
  @IsString()
  @MinLength(1)
  name: string;

  @IsOptional()
  @IsString()
  vehicleType?: string;

  @IsOptional()
  @IsLatitude()
  lat?: number;

  @IsOptional()
  @IsLongitude()
  lng?: number;
}
