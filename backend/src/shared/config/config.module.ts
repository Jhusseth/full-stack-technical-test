import { Global, Module } from '@nestjs/common';
import { APP_CONFIG, appConfigProvider } from './configuration';

/** Expone la configuración tipada y validada (APP_CONFIG) a toda la aplicación. */
@Global()
@Module({
  providers: [appConfigProvider],
  exports: [APP_CONFIG],
})
export class AppConfigModule {}
