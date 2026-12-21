import { describe, expect, it } from 'vitest';
import { computeFinanceKpis, computePerAnimalProfit } from '../src/modules/finances/finances.service';

describe('Finances KPI & cost-per-litre calculations', () => {
  it('computes exact KES cash flow and per-litre unit economics', () => {
    const kpis = computeFinanceKpis({
      milkRevenueCollectedCents: 30000_00, // KES 30,000
      milkBilledCents: 33000_00, // KES 33,000
      otherIncomeCents: 6000_00, // KES 6,000 (manure + calf)
      totalExpensesCents: 18000_00, // KES 18,000
      totalLitresProduced: 600,
      totalLitresDelivered: 550,
    });

    expect(kpis).toEqual({
      milkRevenueCollectedKes: 30000,
      milkBilledKes: 33000,
      otherIncomeKes: 6000,
      totalCashInKes: 36000,
      totalExpensesKes: 18000,
      netCashFlowKes: 18000,
      totalLitresProduced: 600,
      totalLitresDelivered: 550,
      costPerLitreKes: 30,
      revenuePerLitreKes: 50,
      billedPerLitreKes: 60,
      netMarginPerLitreKes: 30,
    });
  });

  it('handles negative net cash flow and zero-milk periods safely without NaN/Infinity', () => {
    const kpis = computeFinanceKpis({
      milkRevenueCollectedCents: 0,
      milkBilledCents: 0,
      otherIncomeCents: 1000_00,
      totalExpensesCents: 4500_00,
      totalLitresProduced: 0,
      totalLitresDelivered: 0,
    });

    expect(kpis.totalCashInKes).toBe(1000);
    expect(kpis.totalExpensesKes).toBe(4500);
    expect(kpis.netCashFlowKes).toBe(-3500);
    expect(kpis.costPerLitreKes).toBeNull();
    expect(kpis.revenuePerLitreKes).toBeNull();
    expect(kpis.billedPerLitreKes).toBeNull();
    expect(kpis.netMarginPerLitreKes).toBeNull();
  });

  it('computes per-animal milk revenue attribution, direct costs, and net direct profit', () => {
    const rows = computePerAnimalProfit({
      totalFarmMilkRevenueCents: 30000_00, // KES 30,000
      animals: [
        {
          animalId: 'cow-1',
          animalName: 'Daisy',
          tagNumber: 'KE-001',
          status: 'MILKING',
          totalLitresProduced: 400,
          sellableLitres: 400,
          feedCostCents: 5000_00,
          healthCostCents: 1500_00,
          breedingCostCents: 0,
        },
        {
          animalId: 'cow-2',
          animalName: 'Bella',
          tagNumber: 'KE-002',
          status: 'MILKING',
          totalLitresProduced: 200,
          sellableLitres: 200,
          feedCostCents: 4000_00,
          healthCostCents: 5000_00,
          breedingCostCents: 2000_00,
        },
      ],
    });

    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      animalId: 'cow-1',
      milkRevenueKes: 20000,
      feedCostKes: 5000,
      healthCostKes: 1500,
      breedingCostKes: 0,
      totalDirectCostKes: 6500,
      netDirectProfitKes: 13500,
      profitPerLitreKes: 33.75,
    });
    expect(rows[1]).toMatchObject({
      animalId: 'cow-2',
      milkRevenueKes: 10000,
      totalDirectCostKes: 11000,
      netDirectProfitKes: -1000,
      profitPerLitreKes: -5,
    });
  });
});
