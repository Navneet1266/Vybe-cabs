import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from "typeorm";

export enum RideOfferStatus {
  OFFERED = "OFFERED",
  ACCEPTED = "ACCEPTED",
  REJECTED = "REJECTED",
  EXPIRED = "EXPIRED",
}

@Entity("ride_offers")
@Index("uq_ride_driver_round", ["rideId", "driverId", "round"], { unique: true })
// belt and suspenders -- Redis SETNX is what actually arbitrates the race
@Index("uq_ride_single_acceptance", ["rideId"], {
  unique: true,
  where: `"status" = 'ACCEPTED'`,
})
export class RideOffer {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ name: "ride_id" })
  rideId: string;

  @Column({ name: "driver_id" })
  driverId: string;

  @Column()
  round: number;

  @Column({ type: "enum", enum: RideOfferStatus, default: RideOfferStatus.OFFERED })
  status: RideOfferStatus;

  @CreateDateColumn({ name: "offered_at" })
  offeredAt: Date;

  @Column({ name: "responded_at", type: "timestamptz", nullable: true })
  respondedAt: Date | null;
}
