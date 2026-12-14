import { Controller, Get } from '@nestjs/common';
import { AppService } from './app.service.js';

@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get()
  getHello(): string {
    return this.appService.getHello();
  }
}





// import { Controller, Get } from '@nestjs/common';
// import { AppService } from './app.service.js';
// import { StorageService } from './storage/storage.service.js';

// @Controller()
// export class AppController {
//   constructor(
//     private readonly appService: AppService,
//     private readonly storage: StorageService,
//   ) {}

//   @Get()
//   getHello(): string {
//     return this.appService.getHello();
//   }

//   @Get('storage-test')
//   async storageTest() {
//     const key = 'test/hello.txt';
//     await this.storage.upload(key, Buffer.from('Hello from RustFS!'), 'text/plain');
//     const url = await this.storage.getPresignedUrl(key, 300);
//     return { key, url };
//   }


// @Get('storage-test-delete')
// async storageTestDelete() {
//   const key = 'test/hello.txt';
//   await this.storage.delete(key);
//   return { deleted: key };
// }
// }
