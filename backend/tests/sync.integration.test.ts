import crypto from 'crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/config/prisma';
import { seedRbac } from '../prisma/seed';
import { getNairobiDateString } from '../src/utils/date';

const app = createApp();

const suffix = String(Math.floor(100000 + Math.random() * 899999));
const ownerPhone = `077${suffix.slice(0, 7)}`.padEnd(10, '7');
const assistantPhone = `078${suffix.slice(0, 7)}`.padEnd(10, '8');

const createdUserIds: string[] = [];
const createdFarmIds: string[] = [];

describe('Offline Sync Integration: /api/v1/farms/:farmId/sync', () => {
  let ownerToken = '';
  let assistantToken = '';
  let farmId = '';

  const cowId = crypto.randomUUID();
  const milkId = crypto.randomUUID();
  const customerId = crypto.randomUUID();
  const deliveryId = crypto.randomUUID();
  const paymentId = crypto.randomUUID();
  const todayStr = getNairobiDateString();

  beforeAll(async () => {
    await seedRbac(prisma);

    const reg = await request(app).post('/api/v1/auth/register').send({
      fullName: 'Grace Wanjiku',
      phone: ownerPhone,
      password: 'OwnerPassword123!',
      farmName: 'Nyeri Sync Dairy',
      farmLocation: 'Nyeri',
    });
    ownerToken = reg.body.data.accessToken;
    farmId = reg.body.data.memberships[0].farmId;
    createdUserIds.push(reg.body.data.user.id);
    createdFarmIds.push(farmId);

    const inv = await request(app)
      .post(`/api/v1/farms/${farmId}/members/invitations`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ phone: assistantPhone, inviteeName: 'Peter Kamau', grantedPermissions: [] });

    const join = await request(app).post('/api/v1/auth/invitations/accept').send({
      phone: assistantPhone,
      inviteCode: inv.body.data.invitation.inviteCode,
      fullName: 'Peter Kamau',
      password: 'AssistantPassword123!',
    });
    assistantToken = join.body.data.accessToken;
    createdUserIds.push(join.body.data.user.id);
  });

  afterAll(async () => {
    if (createdFarmIds.length > 0) {
      await prisma.auditLog.deleteMany({ where: { farmId: { in: createdFarmIds } } });
      await prisma.farm.deleteMany({ where: { id: { in: createdFarmIds } } });
    }
    if (createdUserIds.length > 0) {
      await prisma.auditLog.deleteMany({ where: { actorUserId: { in: createdUserIds } } });
      await prisma.refreshToken.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await prisma.$disconnect();
  });

  it('applies a full offline batch in order with client UUIDs and guarantees idempotency on replay', async () => {
    const batchPayload = {
      deviceId: 'owner-phone-1',
      mutations: [
        {
          clientMutationId: 'mut-animal-1',
          entityType: 'Animal',
          entityId: cowId,
          operation: 'CREATE',
          payload: {
            name: 'Daisy',
            tagNumber: 'NY-001',
            breed: 'Friesian',
            origin: 'PURCHASED',
            purchasePriceKes: 120000,
            status: 'MILKING',
          },
        },
        {
          clientMutationId: 'mut-milk-1',
          entityType: 'MilkProduction',
          entityId: milkId,
          operation: 'CREATE',
          payload: {
            animalId: cowId,
            recordDate: todayStr,
            session: 'MORNING',
            quantityLitres: 14.5,
            homeUseLitres: 1.5,
            soldLitres: 13,
            spoiledLitres: 0,
          },
        },
        {
          clientMutationId: 'mut-customer-1',
          entityType: 'Customer',
          entityId: customerId,
          operation: 'CREATE',
          payload: {
            name: 'Mama Njeri',
            phone: '0712345678',
            agreedPricePerLitre: 60,
            expectedDailyLitres: 5,
            status: 'ACTIVE',
          },
        },
        {
          clientMutationId: 'mut-delivery-1',
          entityType: 'MilkDelivery',
          entityId: deliveryId,
          operation: 'CREATE',
          payload: {
            customerId,
            deliveryDate: todayStr,
            quantityLitres: 5,
            deliveryStatus: 'DELIVERED',
          },
        },
        {
          clientMutationId: 'mut-payment-1',
          entityType: 'Payment',
          entityId: paymentId,
          operation: 'CREATE',
          payload: {
            customerId,
            paymentDate: todayStr,
            amountKes: 300,
            method: 'MPESA',
            referenceCode: 'SYNC001',
          },
        },
      ],
    };

    const res = await request(app)
      .post(`/api/v1/farms/${farmId}/sync`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send(batchPayload);

    expect(res.status).toBe(200);
    expect(res.body.data.summary).toEqual({
      total: 5,
      applied: 5,
      conflicts: 0,
      rejected: 0,
    });
    expect(res.body.data.results.every((r: { alreadyProcessed: boolean }) => !r.alreadyProcessed)).toBe(true);

    // Replay the exact same batch — must be 100% idempotent (no duplicates or errors)
    const replay = await request(app)
      .post(`/api/v1/farms/${farmId}/sync`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send(batchPayload);

    expect(replay.status).toBe(200);
    expect(replay.body.data.summary.applied).toBe(5);
    expect(replay.body.data.results.every((r: { alreadyProcessed: boolean }) => r.alreadyProcessed)).toBe(true);

    const payments = await prisma.payment.findMany({ where: { farmId } });
    expect(payments).toHaveLength(1);
  });

  it('detects optimistic version conflicts and domain conflicts without aborting valid mutations', async () => {
    // First valid update bumps cow from v1 -> v2
    const update1 = await request(app)
      .post(`/api/v1/farms/${farmId}/sync`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        deviceId: 'owner-phone-1',
        mutations: [
          {
            clientMutationId: 'mut-animal-upd-1',
            entityType: 'Animal',
            entityId: cowId,
            operation: 'UPDATE',
            baseVersion: 1,
            payload: { notes: 'Updated on device 1' },
          },
        ],
      });
    expect(update1.status).toBe(200);
    expect(update1.body.data.results[0].status).toBe('APPLIED');
    expect(update1.body.data.results[0].serverVersion).toBe(2);

    // Second device sends stale baseVersion: 1 AND duplicate morning milk AND valid evening milk
    const secondDevice = await request(app)
      .post(`/api/v1/farms/${farmId}/sync`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        deviceId: 'owner-phone-2',
        mutations: [
          {
            clientMutationId: 'mut-animal-stale',
            entityType: 'Animal',
            entityId: cowId,
            operation: 'UPDATE',
            baseVersion: 1,
            payload: { notes: 'Stale edit' },
          },
          {
            clientMutationId: 'mut-milk-dup',
            entityType: 'MilkProduction',
            entityId: crypto.randomUUID(),
            operation: 'CREATE',
            payload: {
              animalId: cowId,
              recordDate: todayStr,
              session: 'MORNING',
              quantityLitres: 10,
            },
          },
          {
            clientMutationId: 'mut-milk-evening',
            entityType: 'MilkProduction',
            entityId: crypto.randomUUID(),
            operation: 'CREATE',
            payload: {
              animalId: cowId,
              recordDate: todayStr,
              session: 'EVENING',
              quantityLitres: 11,
            },
          },
        ],
      });

    expect(secondDevice.status).toBe(200);
    expect(secondDevice.body.data.summary).toEqual({
      total: 3,
      applied: 1,
      conflicts: 2,
      rejected: 0,
    });
    expect(secondDevice.body.data.results[0].conflictDetails.code).toBe('VERSION_CONFLICT');
    expect(secondDevice.body.data.results[1].status).toBe('CONFLICT');
    expect(secondDevice.body.data.results[2].status).toBe('APPLIED');
  });

  it('enforces RBAC on sync push and filters financial data on /sync/pull for assistants', async () => {
    const asstPush = await request(app)
      .post(`/api/v1/farms/${farmId}/sync`)
      .set('Authorization', `Bearer ${assistantToken}`)
      .send({
        deviceId: 'assistant-phone-1',
        mutations: [
          {
            clientMutationId: 'asst-forbidden-cow',
            entityType: 'Animal',
            entityId: crypto.randomUUID(),
            operation: 'CREATE',
            payload: { name: 'Unauthorized Cow', tagNumber: 'NO-1', breed: 'Jersey' },
          },
          {
            clientMutationId: 'asst-allowed-delivery',
            entityType: 'MilkDelivery',
            entityId: crypto.randomUUID(),
            operation: 'CREATE',
            payload: {
              customerId,
              deliveryDate: todayStr,
              quantityLitres: 2,
              deliveryStatus: 'DELIVERED',
            },
          },
        ],
      });

    expect(asstPush.status).toBe(200);
    expect(asstPush.body.data.results[0].status).toBe('REJECTED');
    expect(asstPush.body.data.results[0].conflictDetails.code).toBe('FORBIDDEN');
    expect(asstPush.body.data.results[1].status).toBe('APPLIED');

    // Assistant pull must hide payments, balances, and cow purchasePriceKes
    const asstPull = await request(app)
      .get(`/api/v1/farms/${farmId}/sync/pull`)
      .set('Authorization', `Bearer ${assistantToken}`);
    expect(asstPull.status).toBe(200);
    expect(asstPull.body.data.changes.animals[0].purchasePriceKes).toBeNull();
    expect(asstPull.body.data.changes.customers[0].balance).toBeNull();
    expect(asstPull.body.data.changes.payments).toEqual([]);

    // Owner pull sees full financial data and sync history
    const ownerPull = await request(app)
      .get(`/api/v1/farms/${farmId}/sync/pull`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(ownerPull.status).toBe(200);
    expect(ownerPull.body.data.changes.animals[0].purchasePriceKes).toBe(120000);
    expect(ownerPull.body.data.changes.payments).toHaveLength(1);

    const history = await request(app)
      .get(`/api/v1/farms/${farmId}/sync/history`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(history.status).toBe(200);
    expect(history.body.data.operations.length).toBeGreaterThanOrEqual(8);
  });
});
