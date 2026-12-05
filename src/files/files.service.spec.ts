import { NotFoundException } from '@nestjs/common';
import type { StorageDisk, StoredUpload } from '@nestjs/storage';
import type { FilesRepository } from './files.repository.js';
import { FilesService } from './files.service.js';

const upload: StoredUpload = {
  fieldname: 'file',
  originalname: '../../etc/re\u0000port.pdf',
  encoding: '7bit',
  mimetype: 'application/pdf',
  size: 1234,
  key: 'abc.pdf',
  contentType: 'application/pdf',
};

describe('FilesService', () => {
  let repo: { create: ReturnType<typeof vi.fn>; deleteOwned: ReturnType<typeof vi.fn> };
  let disk: { delete: ReturnType<typeof vi.fn> };
  let service: FilesService;

  beforeEach(() => {
    repo = { create: vi.fn(), deleteOwned: vi.fn() };
    disk = { delete: vi.fn().mockResolvedValue(undefined) };
    service = new FilesService(repo as unknown as FilesRepository, disk as unknown as StorageDisk);
  });

  it('records the detected type and a cleaned display name', async () => {
    repo.create.mockImplementation(async (values) => ({ id: 1, createdAt: new Date(), ...values }));
    await service.record(7, upload);
    expect(repo.create).toHaveBeenCalledWith({
      ownerId: 7,
      storageKey: 'abc.pdf',
      name: 'report.pdf',
      contentType: 'application/pdf',
      size: 1234,
    });
    expect(disk.delete).not.toHaveBeenCalled();
  });

  it('deletes the stored object when the record cannot be saved', async () => {
    const failure = new Error('database down');
    repo.create.mockRejectedValue(failure);
    await expect(service.record(7, upload)).rejects.toBe(failure);
    expect(disk.delete).toHaveBeenCalledWith('abc.pdf');
  });

  it('deletes the record, then the object', async () => {
    repo.deleteOwned.mockResolvedValue({ storageKey: 'abc.pdf' });
    await service.remove(7, 1);
    expect(repo.deleteOwned).toHaveBeenCalledWith(7, 1);
    expect(disk.delete).toHaveBeenCalledWith('abc.pdf');
  });

  it("answers 404 for a file that isn't the caller's, and touches no object", async () => {
    repo.deleteOwned.mockResolvedValue(null);
    await expect(service.remove(7, 1)).rejects.toBeInstanceOf(NotFoundException);
    expect(disk.delete).not.toHaveBeenCalled();
  });

  it('still succeeds when the object cleanup fails', async () => {
    repo.deleteOwned.mockResolvedValue({ storageKey: 'abc.pdf' });
    disk.delete.mockRejectedValue(new Error('S3 unavailable'));
    await expect(service.remove(7, 1)).resolves.toBeUndefined();
  });
});
