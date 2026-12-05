import request from 'supertest';
import { createTestApp } from './create-test-app.js';

// The smallest valid PNG: its signature is what the upload's type detection reads.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

describe('Files (e2e)', () => {
  let testApp: Awaited<ReturnType<typeof createTestApp>>;
  const http = () => request(testApp.app.getHttpServer());

  async function signUp(email: string) {
    const password = 'correct horse battery';
    await http().post('/auth/register').send({ email, password }).expect(201);
    const res = await http().post('/auth/token').send({ email, password }).expect(200);
    return `Bearer ${res.body.accessToken}`;
  }

  beforeEach(async () => {
    testApp = await createTestApp();
  });

  afterEach(async () => {
    await testApp.close();
  });

  it('uploads, lists, reads, downloads and deletes a file for its owner', async () => {
    const auth = await signUp('ada@example.com');

    const uploaded = await http()
      .post('/files')
      .set('Authorization', auth)
      .attach('file', PNG, 'pixel.png')
      .expect(201);
    expect(uploaded.body).toEqual({
      id: expect.any(Number),
      name: 'pixel.png',
      contentType: 'image/png',
      size: PNG.length,
      createdAt: expect.any(String),
    });
    const id = uploaded.body.id;
    expect(testApp.disk.keys()).toHaveLength(1);

    const list = await http().get('/files').set('Authorization', auth).expect(200);
    expect(list.body).toEqual({ items: [uploaded.body], nextCursor: null });

    await http().get(`/files/${id}`).set('Authorization', auth).expect(200, uploaded.body);

    const download = await http()
      .get(`/files/${id}/download`)
      .set('Authorization', auth)
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      })
      .expect(200)
      .expect('Content-Type', 'image/png');
    expect(Buffer.compare(download.body, PNG)).toBe(0);
    expect(download.headers['content-disposition']).toContain('pixel.png');

    await http().delete(`/files/${id}`).set('Authorization', auth).expect(204);
    await http().get(`/files/${id}`).set('Authorization', auth).expect(404);
    expect(testApp.disk.keys()).toHaveLength(0);
  });

  it("hides one user's files from another", async () => {
    const owner = await signUp('owner@example.com');
    const other = await signUp('other@example.com');
    const { body } = await http().post('/files').set('Authorization', owner).attach('file', PNG, 'a.png').expect(201);

    await http().get(`/files/${body.id}`).set('Authorization', other).expect(404);
    await http().get(`/files/${body.id}/download`).set('Authorization', other).expect(404);
    await http().delete(`/files/${body.id}`).set('Authorization', other).expect(404);
    await http().get('/files').set('Authorization', other).expect(200, { items: [], nextCursor: null });
  });

  it('requires a token, and stores nothing without one', async () => {
    await http().get('/files').expect(401);
    await http().post('/files').attach('file', PNG, 'a.png').expect(401);
    expect(testApp.disk.keys()).toHaveLength(0);
  });

  it('refuses types outside the allow-list before storing them', async () => {
    const auth = await signUp('ada@example.com');
    await http()
      .post('/files')
      .set('Authorization', auth)
      .attach('file', Buffer.from('<script>alert(1)</script>'), { filename: 'x.png', contentType: 'image/png' })
      .expect(415);
    expect(testApp.disk.keys()).toHaveLength(0);
  });

  it('answers 400 without a file and for a bad id', async () => {
    const auth = await signUp('ada@example.com');
    await http().post('/files').set('Authorization', auth).field('name', 'x').expect(400);
    await http().get('/files/abc').set('Authorization', auth).expect(400);
  });

  it('pages with a cursor', async () => {
    const auth = await signUp('ada@example.com');
    for (const name of ['1.png', '2.png', '3.png']) {
      await http().post('/files').set('Authorization', auth).attach('file', PNG, name).expect(201);
    }
    const first = await http().get('/files?limit=2').set('Authorization', auth).expect(200);
    expect(first.body.items.map((f: { name: string }) => f.name)).toEqual(['1.png', '2.png']);
    const second = await http()
      .get(`/files?limit=2&after=${first.body.nextCursor}`)
      .set('Authorization', auth)
      .expect(200);
    expect(second.body.items.map((f: { name: string }) => f.name)).toEqual(['3.png']);
    expect(second.body.nextCursor).toBeNull();
  });
});

describe('Auth (e2e)', () => {
  let testApp: Awaited<ReturnType<typeof createTestApp>>;
  const http = () => request(testApp.app.getHttpServer());

  beforeEach(async () => {
    testApp = await createTestApp();
  });

  afterEach(async () => {
    await testApp.close();
  });

  it('registers, rejects a duplicate email, and signs in', async () => {
    const creds = { email: 'Ada@Example.com', password: 'correct horse battery' };
    const reg = await http().post('/auth/register').send(creds).expect(201);
    expect(reg.body).toEqual({ id: expect.any(Number), email: 'ada@example.com' });
    await http().post('/auth/register').send(creds).expect(409);

    const token = await http().post('/auth/token').send(creds).expect(200);
    const me = await http().get('/auth/me').set('Authorization', `Bearer ${token.body.accessToken}`).expect(200);
    expect(me.body).toEqual(reg.body);
  });

  it('answers a wrong password and an unknown email the same way', async () => {
    await http().post('/auth/register').send({ email: 'ada@example.com', password: 'correct horse battery' });
    const wrong = await http().post('/auth/token').send({ email: 'ada@example.com', password: 'nope' }).expect(401);
    const unknown = await http().post('/auth/token').send({ email: 'bob@example.com', password: 'nope' }).expect(401);
    expect(wrong.body).toEqual(unknown.body);
  });

  it('rejects a short password at sign-up', () => {
    return http().post('/auth/register').send({ email: 'ada@example.com', password: 'short' }).expect(400);
  });
});
