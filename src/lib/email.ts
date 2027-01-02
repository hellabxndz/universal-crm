import "server-only";
import { errorFields, log } from "./log";

export type EmailResult = { sent: true } | { sent: false; reason: string };

export const emailConfigured = () => !!process.env.RESEND_API_KEY && !!process.env.EMAIL_FROM;

/** Account email through Resend. Says so plainly when it isn't connected; nothing is simulated. */
export async function sendEmail(mail: { to: string; fromName: string; subject: string; text: string; replyTo?: string | null }, idempotencyKey: string): Promise<EmailResult> {
  if (!emailConfigured()) return { sent: false, reason: "Email isn't connected." };
  const fromName = mail.fromName.replace(/[<>"\r\n,;:@]/g, " ").trim();
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
      body: JSON.stringify({ from: `${fromName} <${process.env.EMAIL_FROM}>`, to: [mail.to], subject: mail.subject.replace(/[\r\n]+/g, " "), text: mail.text, ...(mail.replyTo ? { reply_to: mail.replyTo } : {}) }),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) return { sent: true };
    log("error", "email.rejected", { status: res.status });
    return { sent: false, reason: "The email provider rejected the message." };
  } catch (e) {
    log("error", "email.failed", errorFields(e));
    return { sent: false, reason: "The email provider couldn't be reached." };
  }
}
