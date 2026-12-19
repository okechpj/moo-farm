import {
  FarmTaskCategory,
  FarmTaskPriority,
  FarmTaskStatus,
  MembershipStatus,
  Prisma,
} from '@prisma/client';
import { Request } from 'express';
import { prisma } from '../../config/prisma';
import { recordAuditLog } from '../../utils/audit';
import {
  formatDateOnly,
  getNairobiDateString,
  parseDateOnly,
  shiftDateString,
} from '../../utils/date';
import { Errors } from '../../utils/errors';

export type TaskDueStatus = 'OVERDUE' | 'DUE_TODAY' | 'UPCOMING' | 'NONE';

export function computeTaskDueStatus(
  dueDateStr: string | null,
  status: FarmTaskStatus,
  todayStr: string,
): TaskDueStatus {
  if (!dueDateStr || status === FarmTaskStatus.COMPLETED || status === FarmTaskStatus.CANCELLED) {
    return 'NONE';
  }
  if (dueDateStr < todayStr) return 'OVERDUE';
  if (dueDateStr === todayStr) return 'DUE_TODAY';
  return 'UPCOMING';
}

type FarmTaskWithRelations = Prisma.FarmTaskGetPayload<{
  include: {
    animal: { select: { id: true; name: true; tagNumber: true } };
    assignedTo: { select: { id: true, fullName: true } };
    createdBy: { select: { id: true, fullName: true } };
    completedBy: { select: { id: true, fullName: true } };
  };
}>;

function serializeTask(row: FarmTaskWithRelations, todayStr: string) {
  const dueDateStr = row.dueDate ? formatDateOnly(row.dueDate) : null;
  const dueStatus = computeTaskDueStatus(dueDateStr, row.status, todayStr);

  return {
    id: row.id,
    farmId: row.farmId,
    title: row.title,
    description: row.description,
    category: row.category,
    priority: row.priority,
    status: row.status,
    dueDate: dueDateStr,
    dueStatus,
    reminderAt: row.reminderAt,
    animalId: row.animalId,
    animal: row.animal,
    assignedToId: row.assignedToId,
    assignedTo: row.assignedTo,
    createdBy: row.createdBy,
    completedBy: row.completedBy,
    completedAt: row.completedAt,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function getTasksSummary(farmId: string, viewerUserId: string) {
  const todayStr = getNairobiDateString();
  const sevenDaysAgo = new Date(`${shiftDateString(todayStr, -7)}T00:00:00.000Z`);

  const [tasks, activeMembers] = await Promise.all([
    prisma.farmTask.findMany({
      where: { farmId },
      include: {
        animal: { select: { id: true, name: true, tagNumber: true } },
        assignedTo: { select: { id: true, fullName: true } },
        createdBy: { select: { id: true, fullName: true } },
        completedBy: { select: { id: true, fullName: true } },
      },
      orderBy: [{ dueDate: 'asc' }, { createdAt: 'desc' }],
    }),
    prisma.farmMembership.findMany({
      where: { farmId, status: MembershipStatus.ACTIVE },
      include: {
        user: { select: { id: true, fullName: true } },
        role: { select: { code: true, name: true } },
      },
      orderBy: { joinedAt: 'asc' },
    }),
  ]);

  let pendingCount = 0;
  let overdueCount = 0;
  let dueTodayCount = 0;
  let assignedToMeCount = 0;
  let completedLast7DaysCount = 0;

  const reminders: ReturnType<typeof serializeTask>[] = [];

  for (const t of tasks) {
    const serialized = serializeTask(t, todayStr);
    if (t.status === FarmTaskStatus.PENDING || t.status === FarmTaskStatus.IN_PROGRESS) {
      pendingCount += 1;
      if (t.assignedToId === viewerUserId) {
        assignedToMeCount += 1;
      }
      if (serialized.dueStatus === 'OVERDUE') {
        overdueCount += 1;
        reminders.push(serialized);
      } else if (serialized.dueStatus === 'DUE_TODAY') {
        dueTodayCount += 1;
        reminders.push(serialized);
      }
    } else if (
      t.status === FarmTaskStatus.COMPLETED &&
      t.completedAt &&
      t.completedAt >= sevenDaysAgo
    ) {
      completedLast7DaysCount += 1;
    }
  }

  return {
    nairobiDate: todayStr,
    pendingCount,
    overdueCount,
    dueTodayCount,
    assignedToMeCount,
    completedLast7DaysCount,
    reminders: reminders.slice(0, 10),
    assignees: activeMembers.map((m) => ({
      userId: m.user.id,
      fullName: m.user.fullName,
      roleCode: m.role.code,
    })),
  };
}

export async function listTasks(
  farmId: string,
  filters: {
    status?: FarmTaskStatus;
    priority?: FarmTaskPriority;
    category?: FarmTaskCategory;
    assignedToId?: string;
    animalId?: string;
    limit: number;
  },
) {
  const todayStr = getNairobiDateString();
  const rows = await prisma.farmTask.findMany({
    where: {
      farmId,
      ...(filters.status ? { status: filters.status } : {}),
      ...(filters.priority ? { priority: filters.priority } : {}),
      ...(filters.category ? { category: filters.category } : {}),
      ...(filters.assignedToId ? { assignedToId: filters.assignedToId } : {}),
      ...(filters.animalId ? { animalId: filters.animalId } : {}),
    },
    include: {
      animal: { select: { id: true, name: true, tagNumber: true } },
      assignedTo: { select: { id: true, fullName: true } },
      createdBy: { select: { id: true, fullName: true } },
      completedBy: { select: { id: true, fullName: true } },
    },
    orderBy: [{ status: 'asc' }, { dueDate: 'asc' }, { createdAt: 'desc' }],
    take: filters.limit,
  });

  return rows.map((r) => serializeTask(r, todayStr));
}

async function validateTaskLinks(
  farmId: string,
  animalId?: string | null,
  assignedToId?: string | null,
) {
  const resolvedAnimalId = animalId && animalId.trim() ? animalId.trim() : null;
  if (resolvedAnimalId) {
    const animal = await prisma.animal.findFirst({
      where: { id: resolvedAnimalId, farmId, archivedAt: null },
      select: { id: true },
    });
    if (!animal) {
      throw Errors.notFound('Selected cow was not found on this farm.');
    }
  }

  const resolvedAssigneeId = assignedToId && assignedToId.trim() ? assignedToId.trim() : null;
  if (resolvedAssigneeId) {
    const member = await prisma.farmMembership.findFirst({
      where: { farmId, userId: resolvedAssigneeId, status: MembershipStatus.ACTIVE },
      select: { id: true },
    });
    if (!member) {
      throw Errors.notFound('Selected team member does not have active access to this farm.');
    }
  }

  return { resolvedAnimalId, resolvedAssigneeId };
}

export async function createTask(
  farmId: string,
  actorUserId: string,
  input: {
    id?: string;
    title: string;
    description?: string | null;
    category: FarmTaskCategory;
    priority: FarmTaskPriority;
    dueDate?: string | null;
    reminderAt?: string | null;
    animalId?: string | null;
    assignedToId?: string | null;
  },
  req: Request,
) {
  const { resolvedAnimalId, resolvedAssigneeId } = await validateTaskLinks(
    farmId,
    input.animalId,
    input.assignedToId,
  );

  const todayStr = getNairobiDateString();
  const dueDate = input.dueDate ? parseDateOnly(input.dueDate, 'dueDate') : null;
  const reminderAt = input.reminderAt ? new Date(input.reminderAt) : null;

  const created = await prisma.$transaction(async (tx) => {
    const row = await tx.farmTask.create({
      data: {
        ...(input.id ? { id: input.id } : {}),
        farmId,
        title: input.title.trim(),
        description: input.description?.trim() || null,
        category: input.category,
        priority: input.priority,
        status: FarmTaskStatus.PENDING,
        dueDate,
        reminderAt,
        animalId: resolvedAnimalId,
        assignedToId: resolvedAssigneeId,
        createdById: actorUserId,
      },
      include: {
        animal: { select: { id: true, name: true, tagNumber: true } },
        assignedTo: { select: { id: true, fullName: true } },
        createdBy: { select: { id: true, fullName: true } },
        completedBy: { select: { id: true, fullName: true } },
      },
    });

    await recordAuditLog(
      {
        farmId,
        actorUserId,
        action: 'task.created',
        entityType: 'FarmTask',
        entityId: row.id,
        afterData: {
          title: row.title,
          category: row.category,
          priority: row.priority,
          dueDate: input.dueDate || null,
          assignedToId: resolvedAssigneeId,
        },
        req,
      },
      tx,
    );

    return row;
  });

  return serializeTask(created, todayStr);
}

export async function updateTask(
  farmId: string,
  taskId: string,
  actorUserId: string,
  input: {
    title?: string;
    description?: string | null;
    category?: FarmTaskCategory;
    priority?: FarmTaskPriority;
    status?: FarmTaskStatus;
    dueDate?: string | null;
    reminderAt?: string | null;
    animalId?: string | null;
    assignedToId?: string | null;
  },
  req: Request,
) {
  const existing = await prisma.farmTask.findFirst({
    where: { id: taskId, farmId },
  });
  if (!existing) {
    throw Errors.notFound('Task not found on this farm.');
  }

  const { resolvedAnimalId, resolvedAssigneeId } = await validateTaskLinks(
    farmId,
    input.animalId !== undefined ? input.animalId : existing.animalId,
    input.assignedToId !== undefined ? input.assignedToId : existing.assignedToId,
  );

  const todayStr = getNairobiDateString();
  const nextDueDate =
    input.dueDate !== undefined
      ? input.dueDate
        ? parseDateOnly(input.dueDate, 'dueDate')
        : null
      : existing.dueDate;
  const nextReminderAt =
    input.reminderAt !== undefined
      ? input.reminderAt
        ? new Date(input.reminderAt)
        : null
      : existing.reminderAt;

  const nextStatus = input.status ?? existing.status;
  const isCompletingNow =
    nextStatus === FarmTaskStatus.COMPLETED && existing.status !== FarmTaskStatus.COMPLETED;
  const isReopeningNow =
    nextStatus !== FarmTaskStatus.COMPLETED && existing.status === FarmTaskStatus.COMPLETED;

  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.farmTask.update({
      where: { id: existing.id },
      data: {
        ...(input.title !== undefined ? { title: input.title.trim() } : {}),
        ...(input.description !== undefined
          ? { description: input.description?.trim() || null }
          : {}),
        ...(input.category !== undefined ? { category: input.category } : {}),
        ...(input.priority !== undefined ? { priority: input.priority } : {}),
        status: nextStatus,
        dueDate: nextDueDate,
        reminderAt: nextReminderAt,
        animalId: resolvedAnimalId,
        assignedToId: resolvedAssigneeId,
        ...(isCompletingNow ? { completedById: actorUserId, completedAt: new Date() } : {}),
        ...(isReopeningNow ? { completedById: null, completedAt: null } : {}),
        version: { increment: 1 },
      },
      include: {
        animal: { select: { id: true, name: true, tagNumber: true } },
        assignedTo: { select: { id: true, fullName: true } },
        createdBy: { select: { id: true, fullName: true } },
        completedBy: { select: { id: true, fullName: true } },
      },
    });

    await recordAuditLog(
      {
        farmId,
        actorUserId,
        action: 'task.updated',
        entityType: 'FarmTask',
        entityId: row.id,
        beforeData: { title: existing.title, status: existing.status, priority: existing.priority },
        afterData: { title: row.title, status: row.status, priority: row.priority },
        req,
      },
      tx,
    );

    return row;
  });

  return serializeTask(updated, todayStr);
}

export async function completeTask(
  farmId: string,
  taskId: string,
  actorUserId: string,
  completed: boolean,
  req: Request,
) {
  const existing = await prisma.farmTask.findFirst({
    where: { id: taskId, farmId },
  });
  if (!existing) {
    throw Errors.notFound('Task not found on this farm.');
  }

  const todayStr = getNairobiDateString();
  const nextStatus = completed ? FarmTaskStatus.COMPLETED : FarmTaskStatus.PENDING;

  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.farmTask.update({
      where: { id: existing.id },
      data: {
        status: nextStatus,
        completedById: completed ? actorUserId : null,
        completedAt: completed ? new Date() : null,
        version: { increment: 1 },
      },
      include: {
        animal: { select: { id: true, name: true, tagNumber: true } },
        assignedTo: { select: { id: true, fullName: true } },
        createdBy: { select: { id: true, fullName: true } },
        completedBy: { select: { id: true, fullName: true } },
      },
    });

    await recordAuditLog(
      {
        farmId,
        actorUserId,
        action: completed ? 'task.completed' : 'task.reopened',
        entityType: 'FarmTask',
        entityId: row.id,
        afterData: { title: row.title, status: row.status },
        req,
      },
      tx,
    );

    return row;
  });

  return serializeTask(updated, todayStr);
}
