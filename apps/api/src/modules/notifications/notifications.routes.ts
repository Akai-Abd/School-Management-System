import { Router } from 'express';
import { dispatchNotificationSchema, sendMessageSchema } from '@school-erp/contracts';
import { Errors } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { prisma } from '../../lib/prisma.js';
import { enqueueNotificationDelivery } from '../../lib/queue.js';
import { requireAuth, requireCsrf, requireModule, requirePermission, requireSchoolContext } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';

export const notificationsRouter = Router();
notificationsRouter.use(requireAuth, requireSchoolContext, requireModule('communications'));

notificationsRouter.get('/', async (req, res, next) => {
  try {
    const canViewAllDeliveries =
      req.auth!.roles.includes('school_admin') || req.auth!.permissions.has('communications.view');
    const items = await req.tenantPrisma!.notification.findMany({
      where: { userId: req.auth!.userId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    const deliveries = canViewAllDeliveries
      ? await req.tenantPrisma!.notificationDelivery.findMany({
          orderBy: { updatedAt: 'desc' },
          take: 30,
        })
      : items.length > 0
        ? await req.tenantPrisma!.notificationDelivery.findMany({
            where: { notificationId: { in: items.map((i) => i.id) } },
            orderBy: { updatedAt: 'desc' },
            take: 30,
          })
        : [];
    res.json({ items, deliveries });
  } catch (err) {
    next(err);
  }
});

notificationsRouter.post('/dispatch', requireCsrf, requirePermission('communications.create'), validateBody(dispatchNotificationSchema), async (req, res, next) => {
  try {
    const schoolId = req.auth!.activeSchoolId!;
    const { recipientUserIds, title, body, channel } = req.body;
    const uniqueRecipientIds = [...new Set(recipientUserIds as string[])];
    const memberships = await req.tenantPrisma!.schoolMembership.findMany({
      where: { userId: { in: uniqueRecipientIds }, status: 'active' },
      select: { userId: true },
    });
    if (memberships.length !== uniqueRecipientIds.length) {
      throw Errors.badRequest('One or more recipients are not active members of this school');
    }

    const phoneByUserId = new Map<string, string>();
    if (channel === 'sms') {
      const [staffRows, guardianRows] = await Promise.all([
        req.tenantPrisma!.staff.findMany({
          where: { userId: { in: uniqueRecipientIds }, deletedAt: null, phone: { not: null } },
          select: { userId: true, phone: true },
        }),
        req.tenantPrisma!.guardian.findMany({
          where: { userId: { in: uniqueRecipientIds }, deletedAt: null },
          select: { userId: true, phone: true },
        }),
      ]);
      for (const s of staffRows) {
        if (s.userId && s.phone?.trim()) phoneByUserId.set(s.userId, s.phone.trim());
      }
      for (const g of guardianRows) {
        if (g.userId && g.phone?.trim() && !phoneByUserId.has(g.userId)) phoneByUserId.set(g.userId, g.phone.trim());
      }
    }

    const created: Array<{ notificationId: string; deliveryId?: string; recipient: string }> = [];
    for (const userId of uniqueRecipientIds) {
      const notif = await req.tenantPrisma!.notification.create({
        data: { schoolId, userId, title, body, category: channel },
      });

      if (channel !== 'in_app') {
        const resolvedRecipient = channel === 'sms' ? (phoneByUserId.get(userId) ?? '') : userId;
        if (channel === 'sms' && !resolvedRecipient) {
          const delivery = await req.tenantPrisma!.notificationDelivery.create({
            data: {
              schoolId,
              notificationId: notif.id,
              channel,
              recipient: userId,
              status: 'failed',
              lastError: 'No phone number found for recipient',
            },
          });
          created.push({ notificationId: notif.id, deliveryId: delivery.id, recipient: userId });
          continue;
        }
        const delivery = await req.tenantPrisma!.notificationDelivery.create({
          data: { schoolId, notificationId: notif.id, channel, recipient: resolvedRecipient, status: 'queued' },
        });
        // Non-blocking queue dispatch: failed external queue never destroys in-app notification (M15-AC2)
        try {
          await enqueueNotificationDelivery({
            schoolId,
            deliveryId: delivery.id,
            channel,
            recipient: resolvedRecipient,
            title,
            body,
          });
        } catch (err) {
          const reason = err instanceof Error ? err.message : String(err);
          logger.warn({ deliveryId: delivery.id, channel, err: reason }, 'Failed to enqueue notification delivery');
          await prisma.notificationDelivery
            .update({ where: { id: delivery.id }, data: { status: 'failed', lastError: reason } })
            .catch(() => undefined);
        }
        created.push({ notificationId: notif.id, deliveryId: delivery.id, recipient: resolvedRecipient });
      } else {
        created.push({ notificationId: notif.id, recipient: userId });
      }
    }

    res.status(201).json({ count: created.length, items: created });
  } catch (err) {
    next(err);
  }
});

notificationsRouter.get('/messages', async (req, res, next) => {
  try {
    const userId = req.auth!.userId;
    const items = await req.tenantPrisma!.message.findMany({
      where: { OR: [{ recipientUserId: userId }, { senderUserId: userId }] },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

notificationsRouter.post('/messages', requireCsrf, validateBody(sendMessageSchema), async (req, res, next) => {
  try {
    const schoolId = req.auth!.activeSchoolId!;
    const recipientMembership = await req.tenantPrisma!.schoolMembership.findFirst({
      where: { userId: req.body.recipientUserId, status: 'active' },
      select: { id: true },
    });
    if (!recipientMembership) {
      throw Errors.badRequest('Recipient is not an active member of this school');
    }
    const msg = await req.tenantPrisma!.message.create({
      data: {
        schoolId,
        senderUserId: req.auth!.userId,
        recipientUserId: req.body.recipientUserId,
        subject: req.body.subject,
        body: req.body.body,
      },
    });
    res.status(201).json(msg);
  } catch (err) {
    next(err);
  }
});

notificationsRouter.patch('/:id/read', requireCsrf, async (req, res, next) => {
  try {
    const id = req.params.id;
    if (!id) throw Errors.badRequest('Notification ID is required');
    const item = await req.tenantPrisma!.notification.findFirst({
      where: { id, userId: req.auth!.userId },
    });
    if (!item) throw Errors.notFound('Notification not found');

    await prisma.notification.update({ where: { id: item.id }, data: { isRead: true } });
    res.json({ read: true });
  } catch (err) {
    next(err);
  }
});
