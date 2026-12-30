import { Module, type DynamicModule } from '@nestjs/common';
import type { AppConfig } from './common/config.js';
import { APP_CONFIG, Database } from './common/database.js';
import { HealthController } from './health/health.controller.js';

@Module({})
export class AppModule {
  static register(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      controllers: [HealthController],
      providers: [{ provide: APP_CONFIG, useValue: config }, Database],
    };
  }
}
