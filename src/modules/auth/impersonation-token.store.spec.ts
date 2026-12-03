import { ImpersonationTokenStore } from './impersonation-token.store';

describe('ImpersonationTokenStore', () => {
  const memoryRedis = {
    isConfigured: () => false,
    isEnabled: () => false,
    getClient: () => null,
  } as never;

  const sample = {
    adminUserId: 'admin1',
    ownerUserId: 'owner1',
    storeId: 'store1',
    storeName: 'Chez Test',
    ownerFullName: 'Alice Vendor',
  };

  it('issues and consumes a one-time impersonation token', async () => {
    const store = new ImpersonationTokenStore(memoryRedis);
    const token = await store.issue(sample, 90);
    const payload = await store.consume(token);
    expect(payload).toEqual(sample);
    await expect(store.consume(token)).resolves.toBeNull();
  });

  it('rejects invalid payload', async () => {
    const store = new ImpersonationTokenStore(memoryRedis);
    await expect(
      store.issue({ ...sample, adminUserId: '' }, 90),
    ).rejects.toThrow('invalid_impersonation_link_payload');
  });
});
