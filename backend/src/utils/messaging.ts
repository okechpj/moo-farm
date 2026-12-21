import { env } from '../config/env';
import { AppError } from './errors';
import { normalizePhoneNumber } from './phone';

export type MessagingChannel = 'SMS' | 'WHATSAPP';
export type MessagingDeliveryMode = 'GATEWAY_SENT' | 'PREVIEW_ONLY';

export interface MessagingCapabilities {
  smsConfigured: boolean;
  whatsappConfigured: boolean;
  smsProvider: string;
  whatsappProvider: string;
}

export interface DispatchMessageInput {
  channel: MessagingChannel;
  toPhone: string;
  message: string;
  metadata?: Record<string, unknown>;
}

export interface DispatchMessageResult {
  delivered: boolean;
  mode: MessagingDeliveryMode;
  provider: string;
  channel: MessagingChannel;
  recipientPhone: string;
  message: string;
  externalMessageId: string | null;
  whatsappUrl: string;
  smsUrl: string;
}

export function buildWhatsAppDeepLink(phoneE164: string, message: string): string {
  const digits = phoneE164.replace(/[^\d]/g, '');
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

export function buildSmsDeepLink(phoneE164: string, message: string): string {
  return `sms:${phoneE164}?body=${encodeURIComponent(message)}`;
}

function hasAfricasTalkingConfig(): boolean {
  return Boolean(env.AT_API_KEY?.trim() && env.AT_USERNAME?.trim());
}

function hasTwilioSmsConfig(): boolean {
  return Boolean(
    env.TWILIO_ACCOUNT_SID?.trim() &&
      env.TWILIO_AUTH_TOKEN?.trim() &&
      env.TWILIO_SMS_FROM?.trim(),
  );
}

function hasTwilioWhatsAppConfig(): boolean {
  return Boolean(
    env.TWILIO_ACCOUNT_SID?.trim() &&
      env.TWILIO_AUTH_TOKEN?.trim() &&
      env.TWILIO_WHATSAPP_FROM?.trim(),
  );
}

function hasWhatsAppCloudConfig(): boolean {
  return Boolean(env.WHATSAPP_CLOUD_TOKEN?.trim() && env.WHATSAPP_CLOUD_PHONE_NUMBER_ID?.trim());
}

function hasWebhookConfig(): boolean {
  return Boolean(env.MESSAGING_WEBHOOK_URL?.trim());
}

export function resolveProviderForChannel(channel: MessagingChannel): string {
  const forced = env.MESSAGING_PROVIDER;
  if (forced === 'log') return 'log';

  if (channel === 'SMS') {
    if (forced === 'africastalking') return hasAfricasTalkingConfig() ? 'africastalking' : 'log';
    if (forced === 'twilio') return hasTwilioSmsConfig() ? 'twilio' : 'log';
    if (forced === 'webhook') return hasWebhookConfig() ? 'webhook' : 'log';
    if (hasAfricasTalkingConfig()) return 'africastalking';
    if (hasTwilioSmsConfig()) return 'twilio';
    if (hasWebhookConfig()) return 'webhook';
    return 'log';
  }

  // WHATSAPP
  if (forced === 'twilio') return hasTwilioWhatsAppConfig() ? 'twilio' : 'log';
  if (forced === 'whatsapp_cloud') return hasWhatsAppCloudConfig() ? 'whatsapp_cloud' : 'log';
  if (forced === 'webhook') return hasWebhookConfig() ? 'webhook' : 'log';
  if (hasTwilioWhatsAppConfig()) return 'twilio';
  if (hasWhatsAppCloudConfig()) return 'whatsapp_cloud';
  if (hasWebhookConfig()) return 'webhook';
  return 'log';
}

export function getMessagingCapabilities(): MessagingCapabilities {
  const smsProvider = resolveProviderForChannel('SMS');
  const whatsappProvider = resolveProviderForChannel('WHATSAPP');
  return {
    smsConfigured: smsProvider !== 'log',
    whatsappConfigured: whatsappProvider !== 'log',
    smsProvider,
    whatsappProvider,
  };
}

async function sendViaAfricasTalking(
  toPhone: string,
  message: string,
): Promise<{ externalMessageId: string | null }> {
  const url = env.AT_SANDBOX
    ? 'https://api.sandbox.africastalking.com/version1/messaging'
    : 'https://api.africastalking.com/version1/messaging';

  const body = new URLSearchParams({
    username: env.AT_USERNAME!,
    to: toPhone,
    message,
    ...(env.AT_SENDER_ID?.trim() ? { from: env.AT_SENDER_ID.trim() } : {}),
  });

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
      apiKey: env.AT_API_KEY!,
    },
    body: body.toString(),
  });

  const payload = (await res.json().catch(() => ({}))) as {
    SMSMessageData?: {
      Message?: string;
      Recipients?: Array<{ status?: string; statusCode?: number; messageId?: string }>;
    };
  };

  if (!res.ok) {
    throw new AppError(
      502,
      'MESSAGING_GATEWAY_ERROR',
      `Africa's Talking SMS request failed (${res.status})`,
      payload,
    );
  }

  const firstRecipient = payload.SMSMessageData?.Recipients?.[0];
  if (firstRecipient && firstRecipient.statusCode && firstRecipient.statusCode >= 400) {
    throw new AppError(
      502,
      'MESSAGING_GATEWAY_ERROR',
      `Africa's Talking rejected recipient: ${firstRecipient.status ?? 'Unknown error'}`,
      firstRecipient,
    );
  }

  return { externalMessageId: firstRecipient?.messageId ?? null };
}

async function sendViaTwilio(
  channel: MessagingChannel,
  toPhone: string,
  message: string,
): Promise<{ externalMessageId: string | null }> {
  const sid = env.TWILIO_ACCOUNT_SID!;
  const auth = Buffer.from(`${sid}:${env.TWILIO_AUTH_TOKEN!}`).toString('base64');
  const url = `https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`;

  const fromRaw = channel === 'WHATSAPP' ? env.TWILIO_WHATSAPP_FROM! : env.TWILIO_SMS_FROM!;
  const from =
    channel === 'WHATSAPP' && !fromRaw.startsWith('whatsapp:') ? `whatsapp:${fromRaw}` : fromRaw;
  const to = channel === 'WHATSAPP' ? `whatsapp:${toPhone}` : toPhone;

  const body = new URLSearchParams({ From: from, To: to, Body: message });
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${auth}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: body.toString(),
  });

  const payload = (await res.json().catch(() => ({}))) as { sid?: string; message?: string };
  if (!res.ok) {
    throw new AppError(
      502,
      'MESSAGING_GATEWAY_ERROR',
      payload.message ?? `Twilio ${channel} request failed (${res.status})`,
      payload,
    );
  }

  return { externalMessageId: payload.sid ?? null };
}

async function sendViaWhatsAppCloud(
  toPhone: string,
  message: string,
): Promise<{ externalMessageId: string | null }> {
  const url = `https://graph.facebook.com/v21.0/${env.WHATSAPP_CLOUD_PHONE_NUMBER_ID!}/messages`;
  const toDigits = toPhone.replace(/[^\d]/g, '');

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.WHATSAPP_CLOUD_TOKEN!}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to: toDigits,
      type: 'text',
      text: { body: message },
    }),
  });

  const payload = (await res.json().catch(() => ({}))) as {
    messages?: Array<{ id?: string }>;
    error?: { message?: string };
  };

  if (!res.ok) {
    throw new AppError(
      502,
      'MESSAGING_GATEWAY_ERROR',
      payload.error?.message ?? `WhatsApp Cloud API request failed (${res.status})`,
      payload,
    );
  }

  return { externalMessageId: payload.messages?.[0]?.id ?? null };
}

async function sendViaWebhook(
  channel: MessagingChannel,
  toPhone: string,
  message: string,
  metadata?: Record<string, unknown>,
): Promise<{ externalMessageId: string | null }> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (env.MESSAGING_WEBHOOK_SECRET?.trim()) {
    headers['X-Webhook-Secret'] = env.MESSAGING_WEBHOOK_SECRET.trim();
  }

  const res = await fetch(env.MESSAGING_WEBHOOK_URL!, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      channel,
      to: toPhone,
      message,
      metadata: metadata ?? {},
    }),
  });

  const payload = (await res.json().catch(() => ({}))) as { id?: string; messageId?: string };
  if (!res.ok) {
    throw new AppError(
      502,
      'MESSAGING_GATEWAY_ERROR',
      `Messaging webhook request failed (${res.status})`,
      payload,
    );
  }

  return { externalMessageId: payload.messageId ?? payload.id ?? null };
}

export async function dispatchMessage(
  input: DispatchMessageInput,
): Promise<DispatchMessageResult> {
  const recipientPhone = normalizePhoneNumber(input.toPhone);
  const message = input.message.trim();
  const provider = resolveProviderForChannel(input.channel);

  const whatsappUrl = buildWhatsAppDeepLink(recipientPhone, message);
  const smsUrl = buildSmsDeepLink(recipientPhone, message);

  if (provider === 'log') {
    return {
      delivered: false,
      mode: 'PREVIEW_ONLY',
      provider,
      channel: input.channel,
      recipientPhone,
      message,
      externalMessageId: null,
      whatsappUrl,
      smsUrl,
    };
  }

  let externalMessageId: string | null = null;
  if (provider === 'africastalking') {
    const res = await sendViaAfricasTalking(recipientPhone, message);
    externalMessageId = res.externalMessageId;
  } else if (provider === 'twilio') {
    const res = await sendViaTwilio(input.channel, recipientPhone, message);
    externalMessageId = res.externalMessageId;
  } else if (provider === 'whatsapp_cloud') {
    const res = await sendViaWhatsAppCloud(recipientPhone, message);
    externalMessageId = res.externalMessageId;
  } else if (provider === 'webhook') {
    const res = await sendViaWebhook(input.channel, recipientPhone, message, input.metadata);
    externalMessageId = res.externalMessageId;
  }

  return {
    delivered: true,
    mode: 'GATEWAY_SENT',
    provider,
    channel: input.channel,
    recipientPhone,
    message,
    externalMessageId,
    whatsappUrl,
    smsUrl,
  };
}
