import { Module } from '@nestjs/common';
import { SettingsModule } from '@/settings/settings.module';
import { RedisModule } from '@/redis/redis.module';
import { IndexerService } from './indexer.service';

// Spec 131, T007
@Module({
  imports: [SettingsModule, RedisModule],
  providers: [IndexerService],
  exports: [IndexerService],
})
export class IndexerSearchModule {}
