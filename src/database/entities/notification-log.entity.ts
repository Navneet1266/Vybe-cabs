import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from "typeorm";

export enum NotificationEvent {
  OFFER = "OFFER",
  ACCEPTED = "ACCEPTED",
  REJECTED = "REJECTED",
  ASSIGNED = "ASSIGNED",
  OFFER_CLOSED = "OFFER_CLOSED",
}

@Entity("notification_log")
export class NotificationLog {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ name: "ride_id" })
  rideId: string;

  @Column({ name: "driver_id" })
  driverId: string;

  @Column({ type: "enum", enum: NotificationEvent })
  event: NotificationEvent;

  @Column({ type: "jsonb", nullable: true })
  payload: Record<string, unknown> | null;

  @Column({ name: "delivered_via_socket", default: false })
  deliveredViaSocket: boolean;

  @CreateDateColumn({ name: "created_at" })
  createdAt: Date;
}
