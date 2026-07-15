import { IsEnum } from "class-validator";
import { DriverStatus } from "../../database/entities/driver.entity";

export class UpdateStatusDto {
  @IsEnum(DriverStatus)
  status: DriverStatus;
}
