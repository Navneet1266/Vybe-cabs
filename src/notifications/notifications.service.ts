import { Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import {
  NotificationEvent,
  NotificationLog,
} from "../database/entities/notification-log.entity";
import { NotificationsGateway } from "./notifications.gateway";

@Injectable()
export class NotificationsService {
  constructor(
    @InjectRepository(NotificationLog)
    private readonly logRepo: Repository<NotificationLog>,
    private readonly gateway: NotificationsGateway,
  ) {}

  private async record(
    rideId: string,
    driverId: string,
    event: NotificationEvent,
    payload: Record<string, unknown>,
  ): Promise<void> {
    const deliveredViaSocket = this.gateway.isDriverConnected(driverId);
    this.gateway.emitToDriver(driverId, `ride:${event.toLowerCase()}`, payload);
    await this.logRepo.save(
      this.logRepo.create({ rideId, driverId, event, payload, deliveredViaSocket }),
    );
  }

  async notifyOffer(
    rideId: string,
    driverId: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    await this.record(rideId, driverId, NotificationEvent.OFFER, payload);
  }

  async notifyOfferClosed(
    rideId: string,
    driverId: string,
    reason: string,
  ): Promise<void> {
    await this.record(rideId, driverId, NotificationEvent.OFFER_CLOSED, { reason });
  }

  async notifyAssigned(rideId: string, driverId: string): Promise<void> {
    await this.record(rideId, driverId, NotificationEvent.ASSIGNED, { rideId });
  }

  async getLogForRide(rideId: string): Promise<NotificationLog[]> {
    return this.logRepo.find({ where: { rideId }, order: { createdAt: "ASC" } });
  }
}
