import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from "typeorm";

export enum DriverStatus {
  AVAILABLE = "AVAILABLE",
  BUSY = "BUSY",
  OFFLINE = "OFFLINE",
}

@Entity("drivers")
export class Driver {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column()
  name: string;

  @Column({ name: "vehicle_type", default: "sedan" })
  vehicleType: string;

  @Column({ type: "enum", enum: DriverStatus, default: DriverStatus.OFFLINE })
  status: DriverStatus;

  @Column({ name: "current_lat", type: "double precision", nullable: true })
  currentLat: number | null;

  @Column({ name: "current_lng", type: "double precision", nullable: true })
  currentLng: number | null;

  @CreateDateColumn({ name: "created_at" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at" })
  updatedAt: Date;
}
