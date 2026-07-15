import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from "typeorm";

export enum RideStatus {
  REQUESTED = "REQUESTED",
  SEARCHING = "SEARCHING",
  ASSIGNED = "ASSIGNED",
  TIMEOUT = "TIMEOUT",
  NO_DRIVERS_AVAILABLE = "NO_DRIVERS_AVAILABLE",
  CANCELLED = "CANCELLED",
}

@Entity("rides")
export class Ride {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ name: "rider_id" })
  riderId: string;

  @Column({ name: "pickup_lat", type: "double precision" })
  pickupLat: number;

  @Column({ name: "pickup_lng", type: "double precision" })
  pickupLng: number;

  @Column({ type: "enum", enum: RideStatus, default: RideStatus.REQUESTED })
  status: RideStatus;

  @Column({ default: 0 })
  round: number;

  @Column({ name: "assigned_driver_id", type: "uuid", nullable: true })
  assignedDriverId: string | null;

  @CreateDateColumn({ name: "created_at" })
  createdAt: Date;

  @UpdateDateColumn({ name: "updated_at" })
  updatedAt: Date;
}
