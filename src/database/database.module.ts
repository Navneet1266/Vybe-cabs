import { Module } from "@nestjs/common";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { TypeOrmModule } from "@nestjs/typeorm";
import { AppConfig } from "../config/configuration";
import { Driver } from "./entities/driver.entity";
import { Ride } from "./entities/ride.entity";
import { RideOffer } from "./entities/ride-offer.entity";
import { NotificationLog } from "./entities/notification-log.entity";

@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService<AppConfig, true>) => ({
        type: "postgres",
        host: config.get("postgres", { infer: true }).host,
        port: config.get("postgres", { infer: true }).port,
        username: config.get("postgres", { infer: true }).user,
        password: config.get("postgres", { infer: true }).password,
        database: config.get("postgres", { infer: true }).database,
        entities: [Driver, Ride, RideOffer, NotificationLog],
        // TODO: switch to migrations before this touches real data
        synchronize: true,
      }),
    }),
    TypeOrmModule.forFeature([Driver, Ride, RideOffer, NotificationLog]),
  ],
  exports: [TypeOrmModule],
})
export class DatabaseModule {}
