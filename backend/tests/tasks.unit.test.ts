import { FarmTaskStatus } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { completeTaskSchema, createTaskSchema } from '../src/modules/tasks/tasks.schema';
import { computeTaskDueStatus } from '../src/modules/tasks/tasks.service';

describe('Tasks & Notifications Logic (Unit)', () => {
  it('computes task dueStatus accurately for OVERDUE, DUE_TODAY, UPCOMING, and NONE', () => {
    expect(computeTaskDueStatus('2026-12-18', FarmTaskStatus.PENDING, '2026-12-19')).toBe('OVERDUE');
    expect(computeTaskDueStatus('2026-12-19', FarmTaskStatus.IN_PROGRESS, '2026-12-19')).toBe(
      'DUE_TODAY',
    );
    expect(computeTaskDueStatus('2026-12-21', FarmTaskStatus.PENDING, '2026-12-19')).toBe(
      'UPCOMING',
    );
    expect(computeTaskDueStatus(null, FarmTaskStatus.PENDING, '2026-12-19')).toBe('NONE');
    expect(computeTaskDueStatus('2026-12-18', FarmTaskStatus.COMPLETED, '2026-12-19')).toBe('NONE');
    expect(computeTaskDueStatus('2026-12-18', FarmTaskStatus.CANCELLED, '2026-12-19')).toBe('NONE');
  });

  it('validates createTaskSchema and completeTaskSchema', () => {
    const validTask = createTaskSchema.safeParse({
      body: {
        title: 'Clean calf pen',
        category: 'MAINTENANCE',
        priority: 'HIGH',
        dueDate: '2026-12-20',
      },
    });
    expect(validTask.success).toBe(true);

    const shortTitle = createTaskSchema.safeParse({
      body: { title: 'A' },
    });
    expect(shortTitle.success).toBe(false);

    const validComplete = completeTaskSchema.safeParse({
      body: { completed: true },
    });
    expect(validComplete.success).toBe(true);
  });
});
