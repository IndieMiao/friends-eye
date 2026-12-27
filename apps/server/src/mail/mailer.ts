import { createTransport } from "nodemailer";
import type { MailConfig } from "../config.js";

/** 一封纯文本邮件。 */
export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

/** 发信（FEY-C-121）。发不出去时抛错；错误里可能带收件人，记日志前用 describeMailError 只取错误类别。 */
export interface Mailer {
  send(message: MailMessage): Promise<void>;
  close(): void;
}

/**
 * 按配置建一个走通用 SMTP 的发信器；配置是 off 时返回 null（功能关着）。
 * 用 nodemailer：tls 一连上就加密，starttls 要求服务器支持升级、不支持就不发，none 不加密（只许本机，见 readMailConfig）。
 * 不开 nodemailer 自己的日志，连接过程（含登录）不会写进后端日志。
 */
export function createSmtpMailer(config: MailConfig): Mailer | null {
  if (config.kind === "off") return null;
  const transport = createTransport({
    host: config.host,
    port: config.port,
    secure: config.security === "tls",
    requireTLS: config.security === "starttls",
    ignoreTLS: config.security === "none",
    ...(config.auth ? { auth: { user: config.auth.user, pass: config.auth.password } } : {}),
    connectionTimeout: config.timeoutMs,
    greetingTimeout: config.timeoutMs,
    socketTimeout: config.timeoutMs,
    logger: false,
    debug: false,
  });
  return {
    async send(message) {
      await transport.sendMail({
        from: { name: config.from.name, address: config.from.address },
        to: message.to,
        subject: message.subject,
        text: message.text,
      });
    },
    close() {
      transport.close();
    },
  };
}

/**
 * 发信失败时写进日志的内容：只留 nodemailer 的错误类别和 SMTP 应答码，
 * 不留错误原文（可能带收件人、服务器回显的命令），也就不会带出授权码或验证码。
 */
export function describeMailError(error: unknown): { code: string; responseCode: number | null } {
  const { code, responseCode } = (error ?? {}) as { code?: unknown; responseCode?: unknown };
  return {
    code: typeof code === "string" && /^[A-Z_]{1,40}$/.test(code) ? code : "UNKNOWN",
    responseCode: typeof responseCode === "number" ? responseCode : null,
  };
}
