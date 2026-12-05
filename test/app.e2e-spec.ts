import request from 'supertest';
import { createTestApp } from './create-test-app.js';

describe('AppController (e2e)', () => {
  let testApp: Awaited<ReturnType<typeof createTestApp>>;

  beforeEach(async () => {
    testApp = await createTestApp();
  });

  afterEach(async () => {
    await testApp.close();
  });

  it('/ (GET) is public', () => {
    return request(testApp.app.getHttpServer()).get('/').expect(200);
  });
});
