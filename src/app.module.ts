import { Module } from "@nestjs/common";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { BullModule } from "@nestjs/bullmq";
import configuration, { AppConfig } from "./config/configuration";
import { DatabaseModule } from "./database/database.module";
import { RedisModule } from "./redis/redis.module";
import { DriversModule } from "./drivers/drivers.module";
import { RidesModule } from "./rides/rides.module";
import { NotificationsModule } from "./notifications/notifications.module";

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, load: [configuration] }),
    BullModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService<AppConfig, true>) => ({
        connection: {
          host: config.get("redis", { infer: true }).host,
          port: config.get("redis", { infer: true }).port,
        },
      }),
    }),
    DatabaseModule,
    RedisModule,
    DriversModule,
    RidesModule,
    NotificationsModule,
  ],
})
export class AppModule {}
