import { describe, expect, it } from 'vitest';
import { evaluateFeedStockStatus } from '../src/modules/feed/feed.service';

describe('Feed stock status & low-stock alert analytics', () => {
  it('classifies IN_STOCK, LOW_STOCK, and OUT_OF_STOCK with estimated days remaining', () => {
    const healthy = evaluateFeedStockStatus({
      currentStock: 70,
      lowStockThreshold: 20,
      last7DaysUsed: 35, // 5/day -> 14 days left
    });
    expect(healthy).toEqual({
      stockLevel: 'IN_STOCK',
      isLowStock: false,
      avgDailyUsage: 5,
      estimatedDaysRemaining: 14,
    });

    const low = evaluateFeedStockStatus({
      currentStock: 15,
      lowStockThreshold: 20,
      last7DaysUsed: 35, // 5/day -> 3 days left
    });
    expect(low).toEqual({
      stockLevel: 'LOW_STOCK',
      isLowStock: true,
      avgDailyUsage: 5,
      estimatedDaysRemaining: 3,
    });

    const out = evaluateFeedStockStatus({
      currentStock: 0,
      lowStockThreshold: 10,
      last7DaysUsed: 14,
    });
    expect(out).toEqual({
      stockLevel: 'OUT_OF_STOCK',
      isLowStock: true,
      avgDailyUsage: 2,
      estimatedDaysRemaining: 0,
    });
  });

  it('returns null estimatedDaysRemaining when there is no recent usage', () => {
    const status = evaluateFeedStockStatus({
      currentStock: 10,
      lowStockThreshold: 10,
      last7DaysUsed: 0,
    });
    expect(status).toEqual({
      stockLevel: 'LOW_STOCK',
      isLowStock: true,
      avgDailyUsage: 0,
      estimatedDaysRemaining: null,
    });
  });
});
