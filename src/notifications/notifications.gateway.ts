import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  WebSocketGateway,
  WebSocketServer,
} from "@nestjs/websockets";
import { Logger } from "@nestjs/common";
import { Server, Socket } from "socket.io";

function driverRoom(driverId: string): string {
  return `driver:${driverId}`;
}

@WebSocketGateway({ namespace: "/notifications", cors: { origin: "*" } })
export class NotificationsGateway implements OnGatewayConnection, OnGatewayDisconnect {
  private readonly logger = new Logger(NotificationsGateway.name);

  @WebSocketServer()
  server: Server;

  private readonly connectedDrivers = new Set<string>();

  handleConnection(client: Socket) {
    const driverId = this.extractDriverId(client);
    if (!driverId) {
      client.disconnect(true);
      return;
    }
    client.data.driverId = driverId;
    client.join(driverRoom(driverId));
    this.connectedDrivers.add(driverId);
    this.logger.log(`Driver ${driverId} connected (socket ${client.id})`);
  }

  handleDisconnect(client: Socket) {
    const driverId: string | undefined = client.data?.driverId;
    if (driverId) {
      this.connectedDrivers.delete(driverId);
      this.logger.log(`Driver ${driverId} disconnected`);
    }
  }

  isDriverConnected(driverId: string): boolean {
    return this.connectedDrivers.has(driverId);
  }

  emitToDriver(driverId: string, event: string, payload: unknown): void {
    this.server?.to(driverRoom(driverId)).emit(event, payload);
  }

  private extractDriverId(client: Socket): string | null {
    const fromQuery = client.handshake.query.driverId;
    if (typeof fromQuery === "string" && fromQuery.length > 0) return fromQuery;
    return null;
  }
}
