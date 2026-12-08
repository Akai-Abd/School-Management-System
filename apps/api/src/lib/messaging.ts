import crypto from 'node:crypto';
import { env, type AppEnv } from '../config/env.js';
import { logger } from './logger.js';
import { prisma } from './prisma.js';
import { enqueueNotificationDelivery, type NotificationDeliveryJob } from './queue.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function resolveEmailRecipient(recipient: string): Promise<string> {
  if (recipient.includes('@')) return recipient;
  if (UUID_RE.test(recipient)) {
    const user = await prisma.user.findUnique({ where: { id: recipient }, select: { email: true } });
    if (user?.email) return user.email;
  }
  throw new Error(`No email address resolved for recipient "${recipient}"`);
}

export async function deliverExternalNotification(
  job: Pick<NotificationDeliveryJob, 'channel' | 'recipient' | 'title' | 'body'>,
  deps: { fetchImpl?: typeof fetch; config?: AppEnv; resolveEmail?: (recipient: string) => Promise<string> } = {},
): Promise<{ provider: string }> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const cfg = deps.config ?? env;
  const resolveEmail = deps.resolveEmail ?? resolveEmailRecipient;

  if (job.channel === 'email') {
    const to = await resolveEmail(job.recipient);
    if (cfg.EMAIL_WEBHOOK_URL) {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (cfg.WEBHOOK_AUTH_TOKEN) headers.Authorization = `Bearer ${cfg.WEBHOOK_AUTH_TOKEN}`;
      const res = await fetchImpl(cfg.EMAIL_WEBHOOK_URL, {
        method: 'POST',
        headers,
        body: JSON.stringify({ to, subject: job.title, text: job.body }),
      });
      if (!res.ok) throw new Error(`Email webhook failed (${res.status})`);
      return { provider: 'email_webhook' };
    }
    if (cfg.RESEND_API_KEY && cfg.EMAIL_FROM) {
      const res = await fetchImpl('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.RESEND_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ from: cfg.EMAIL_FROM, to: [to], subject: job.title, text: job.body }),
      });
      if (!res.ok) throw new Error(`Resend API failed (${res.status})`);
      return { provider: 'resend' };
    }
    throw new Error('Email provider not configured (set RESEND_API_KEY + EMAIL_FROM or EMAIL_WEBHOOK_URL)');
  }

  if (job.channel === 'sms') {
    const to = job.recipient.trim();
    if (!to) throw new Error('SMS recipient phone number is empty');
    if (cfg.SMS_WEBHOOK_URL) {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (cfg.WEBHOOK_AUTH_TOKEN) headers.Authorization = `Bearer ${cfg.WEBHOOK_AUTH_TOKEN}`;
      const res = await fetchImpl(cfg.SMS_WEBHOOK_URL, {
        method: 'POST',
        headers,
        body: JSON.stringify({ to, message: `${job.title}: ${job.body}` }),
      });
      if (!res.ok) throw new Error(`SMS webhook failed (${res.status})`);
      return { provider: 'sms_webhook' };
    }
    if (cfg.TWILIO_ACCOUNT_SID && cfg.TWILIO_AUTH_TOKEN && cfg.TWILIO_FROM_NUMBER) {
      const auth = Buffer.from(`${cfg.TWILIO_ACCOUNT_SID}:${cfg.TWILIO_AUTH_TOKEN}`).toString('base64');
      const params = new URLSearchParams({
        To: to,
        From: cfg.TWILIO_FROM_NUMBER,
        Body: `${job.title}: ${job.body}`,
      });
      const res = await fetchImpl(
        `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(cfg.TWILIO_ACCOUNT_SID)}/Messages.json`,
        {
          method: 'POST',
          headers: {
            Authorization: `Basic ${auth}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: params.toString(),
        },
      );
      if (!res.ok) throw new Error(`Twilio SMS failed (${res.status})`);
      return { provider: 'twilio' };
    }
    throw new Error('SMS provider not configured (set TWILIO_* or SMS_WEBHOOK_URL)');
  }

  throw new Error(`External provider not configured for channel "${job.channel}"`);
}

/** Creates in-app notifications (when guardian has a user account) and queues email/SMS deliveries. */
export async function notifyStudentGuardians(input: {
  schoolId: string;
  studentIds: string[];
  category: string;
  channel: 'in_app' | 'email' | 'sms';
  buildMessage: (student: { id: string; firstName: string; lastName: string }) => { title: string; body: string };
}): Promise<{ notificationsCreated: number; deliveriesQueued: number }> {
  if (input.studentIds.length === 0) return { notificationsCreated: 0, deliveriesQueued: 0 };

  const students = await prisma.student.findMany({
    where: { schoolId: input.schoolId, id: { in: input.studentIds }, deletedAt: null },
    include: {
      guardians: {
        include: { guardian: true },
      },
    },
  });

  let notificationsCreated = 0;
  let deliveriesQueued = 0;

  for (const student of students) {
    const { title, body } = input.buildMessage(student);
    for (const link of student.guardians) {
      const g = link.guardian;
      if (g.deletedAt) continue;

      let notificationId: string | undefined;
      if (g.userId) {
        const notif = await prisma.notification.create({
          data: { schoolId: input.schoolId, userId: g.userId, title, body, category: input.category },
        });
        notificationId = notif.id;
        notificationsCreated += 1;
      }

      if (input.channel === 'in_app') continue;

      const target =
        input.channel === 'email' ? (g.email ?? g.userId ?? null) : (g.phone ?? null);
      if (!target) continue;

      const delivery = await prisma.notificationDelivery.create({
        data: {
          schoolId: input.schoolId,
          notificationId: notificationId ?? crypto.randomUUID(),
          channel: input.channel,
          recipient: target,
          status: 'queued',
        },
      });
      try {
        await enqueueNotificationDelivery({
          schoolId: input.schoolId,
          deliveryId: delivery.id,
          channel: input.channel,
          recipient: target,
          title,
          body,
        });
        deliveriesQueued += 1;
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        logger.warn({ deliveryId: delivery.id, channel: input.channel, err: reason }, 'Failed to enqueue notification delivery');
        await prisma.notificationDelivery
          .update({
            where: { id: delivery.id },
            data: { status: 'failed', lastError: reason },
          })
          .catch(() => undefined);
      }
    }
  }

  return { notificationsCreated, deliveriesQueued };
}
