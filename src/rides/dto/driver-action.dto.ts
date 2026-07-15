import { IsString, MinLength } from "class-validator";

export class DriverActionDto {
  @IsString()
  @MinLength(1)
  driverId: string;
}
