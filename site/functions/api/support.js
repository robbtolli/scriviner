import { EmailMessage } from 'cloudflare:email';

const SUPPORT_TO = 'scrivener-support@tollitech.com';
const SUPPORT_FROM = 'noreply@tollitech.com';

const ALLOWED_PLATFORMS = new Set([
  'iOS (iPhone)',
  'iPadOS (iPad)',
  'Android',
  'macOS',
  'Windows',
  'Linux',
  'Web',
]);

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && !/[\r\n]/.test(email);
}

function sanitizeHeader(value) {
  return String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
}

function buildRawMimeMessage({ from, to, replyTo, subject, body }) {
  const messageId = `<${crypto.randomUUID()}@tollitech.com>`;
  const date = new Date().toUTCString();
  return [
    `From: Scrivener Support Form <${from}>`,
    `To: <${to}>`,
    `Reply-To: <${replyTo}>`,
    `Subject: ${subject}`,
    `Date: ${date}`,
    `Message-ID: ${messageId}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    '',
    body,
  ].join('\r\n');
}

export async function onRequestPost(context) {
  const { request, env } = context;

  let payload;
  try {
    payload = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON request.' }, 400);
  }

  // Silently accept honeypot hits to avoid tipping off bots
  if (payload.website) {
    return jsonResponse({ ok: true });
  }

  const name = sanitizeHeader(payload.name).slice(0, 100);
  const email = sanitizeHeader(payload.email).slice(0, 150);
  const platform = sanitizeHeader(payload.platform);
  const topic = sanitizeHeader(payload.topic || 'General Question').slice(0, 80);
  const message = String(payload.message ?? '').trim().slice(0, 4000);

  if (!name || !isValidEmail(email) || !ALLOWED_PLATFORMS.has(platform) || !message) {
    return jsonResponse(
      { error: 'Please provide a valid name, email, platform, and message.' },
      400,
    );
  }

  const subject = `[Scrivener Support][${platform}] ${topic} — ${name}`;
  const textBody = [
    `Platform / OS: ${platform}`,
    `Topic: ${topic}`,
    `From: ${name} <${email}>`,
    '',
    'Message:',
    message,
  ].join('\n');

  // Option 1: Native Cloudflare Email Routing binding (SEND_EMAIL)
  if (env.SEND_EMAIL) {
    try {
      const raw = buildRawMimeMessage({
        from: env.SUPPORT_FROM || SUPPORT_FROM,
        to: SUPPORT_TO,
        replyTo: email,
        subject,
        body: textBody,
      });
      const emailMessage = new EmailMessage(
        env.SUPPORT_FROM || SUPPORT_FROM,
        SUPPORT_TO,
        raw,
      );
      await env.SEND_EMAIL.send(emailMessage);
      return jsonResponse({ ok: true });
    } catch (err) {
      console.error('SEND_EMAIL error:', err);
      return jsonResponse({ error: 'Failed to deliver support email.' }, 502);
    }
  }

  // Option 2: Optional Resend API fallback (RESEND_API_KEY)
  if (env.RESEND_API_KEY) {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.RESEND_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: env.SUPPORT_FROM || `Scrivener Support <${SUPPORT_FROM}>`,
          to: [SUPPORT_TO],
          reply_to: email,
          subject,
          text: textBody,
        }),
      });
      if (!res.ok) {
        const detail = await res.text();
        console.error('Resend API error:', detail);
        return jsonResponse({ error: 'Failed to deliver support email.' }, 502);
      }
      return jsonResponse({ ok: true });
    } catch (err) {
      console.error('Resend fetch error:', err);
      return jsonResponse({ error: 'Failed to deliver support email.' }, 502);
    }
  }

  return jsonResponse(
    { error: 'Email delivery is not configured on the server yet.' },
    503,
  );
}
