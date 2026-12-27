import { createServer, type Server, type Socket } from "node:net";

/** 假 SMTP 服务器收到的一封信。 */
export interface ReceivedMail {
  /** AUTH 时用的账号和授权码；没登录时为 null。 */
  auth: { user: string; password: string } | null;
  from: string;
  to: string[];
  /** 整封信原文（信头加信体）。 */
  raw: string;
}

export interface FakeSmtp {
  port: number;
  mails: ReceivedMail[];
  /** 收到过的每一次 AUTH（含没发成信的连接）。 */
  logins: Array<{ user: string; password: string }>;
  /** 下一封信在 RCPT 时被拒（550），用来测发信失败。 */
  rejectNext: boolean;
  /** 等到收满 count 封信。 */
  waitFor(count: number, timeoutMs?: number): Promise<ReceivedMail[]>;
  close(): Promise<void>;
}

/**
 * 只听本机的最小 SMTP 服务器（不加密），够 nodemailer 发一封纯文本信：EHLO、AUTH PLAIN/LOGIN、MAIL、RCPT、DATA、QUIT。
 * 只在测试里用。
 */
export async function startFakeSmtp(): Promise<FakeSmtp> {
  const mails: ReceivedMail[] = [];
  const logins: FakeSmtp["logins"] = [];
  const sockets = new Set<Socket>();
  const state: FakeSmtp = {
    port: 0,
    mails,
    logins,
    rejectNext: false,
    waitFor: async (count, timeoutMs = 5000) => {
      const deadline = Date.now() + timeoutMs;
      while (mails.length < count) {
        if (Date.now() > deadline) throw new Error(`假 SMTP 等了 ${timeoutMs} 毫秒只收到 ${mails.length} 封信`);
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      return mails;
    },
    close: () =>
      new Promise((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };

  const server: Server = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.setEncoding("utf8");
    let buffer = "";
    let auth: ReceivedMail["auth"] = null;
    let loginUser: string | null = null;
    let mode: "command" | "data" | "login-user" | "login-pass" = "command";
    let current: { from: string; to: string[]; lines: string[] } | null = null;
    const reply = (line: string) => socket.write(`${line}\r\n`);
    const decode = (value: string) => Buffer.from(value, "base64").toString("utf8");

    const handle = (line: string) => {
      if (mode === "data") {
        if (line === ".") {
          mode = "command";
          if (current) mails.push({ auth, from: current.from, to: current.to, raw: current.lines.join("\r\n") });
          current = null;
          reply("250 OK queued");
          return;
        }
        current?.lines.push(line.startsWith("..") ? line.slice(1) : line);
        return;
      }
      if (mode === "login-user") {
        loginUser = decode(line);
        mode = "login-pass";
        reply(`334 ${Buffer.from("Password:").toString("base64")}`);
        return;
      }
      if (mode === "login-pass") {
        auth = { user: loginUser ?? "", password: decode(line) };
        logins.push(auth);
        mode = "command";
        reply("235 Authentication successful");
        return;
      }
      const [verb = "", ...rest] = line.split(" ");
      const arg = rest.join(" ");
      switch (verb.toUpperCase()) {
        case "EHLO":
          reply("250-fake-smtp");
          reply("250-AUTH PLAIN LOGIN");
          reply("250 8BITMIME");
          return;
        case "HELO":
          reply("250 fake-smtp");
          return;
        case "AUTH": {
          const [method = "", initial] = arg.split(" ");
          if (method.toUpperCase() === "PLAIN" && initial) {
            const [, user = "", password = ""] = decode(initial).split("\0");
            auth = { user, password };
            logins.push(auth);
            reply("235 Authentication successful");
          } else if (method.toUpperCase() === "LOGIN") {
            if (initial) {
              loginUser = decode(initial);
              mode = "login-pass";
              reply(`334 ${Buffer.from("Password:").toString("base64")}`);
            } else {
              mode = "login-user";
              reply(`334 ${Buffer.from("Username:").toString("base64")}`);
            }
          } else {
            reply("504 Unrecognized authentication type");
          }
          return;
        }
        case "MAIL":
          current = {
            from:
              arg
                .replace(/^FROM:\s*/i, "")
                .replace(/[<>]/g, "")
                .split(" ")[0] ?? "",
            to: [],
            lines: [],
          };
          reply("250 OK");
          return;
        case "RCPT":
          if (state.rejectNext) {
            state.rejectNext = false;
            reply("550 No such user here");
            return;
          }
          current?.to.push(arg.replace(/^TO:\s*/i, "").replace(/[<>]/g, ""));
          reply("250 OK");
          return;
        case "DATA":
          mode = "data";
          reply("354 End data with <CR><LF>.<CR><LF>");
          return;
        case "RSET":
          current = null;
          reply("250 OK");
          return;
        case "NOOP":
          reply("250 OK");
          return;
        case "QUIT":
          reply("221 Bye");
          socket.end();
          return;
        default:
          reply("502 Command not implemented");
      }
    };

    socket.on("data", (chunk: string) => {
      buffer += chunk;
      let index = buffer.indexOf("\r\n");
      while (index !== -1) {
        handle(buffer.slice(0, index));
        buffer = buffer.slice(index + 2);
        index = buffer.indexOf("\r\n");
      }
    });
    socket.on("error", () => {});
    reply("220 fake-smtp ESMTP ready");
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("假 SMTP 没拿到端口");
  state.port = address.port;
  return state;
}

/** 解出信头里某一项（不处理折行以外的编码）。 */
export function mailHeader(raw: string, name: string): string | null {
  const [head = ""] = raw.split("\r\n\r\n");
  const unfolded = head.replace(/\r\n[ \t]+/g, " ");
  const match = unfolded.split("\r\n").find((line) => line.toLowerCase().startsWith(`${name.toLowerCase()}:`));
  return match ? match.slice(name.length + 1).trim() : null;
}

/** 解出信体正文：按 Content-Transfer-Encoding 解 base64 或 quoted-printable。 */
export function mailBody(raw: string): string {
  const separator = raw.indexOf("\r\n\r\n");
  const body = separator === -1 ? "" : raw.slice(separator + 4);
  const encoding = mailHeader(raw, "Content-Transfer-Encoding")?.toLowerCase();
  if (encoding === "base64") return Buffer.from(body.replace(/\s/g, ""), "base64").toString("utf8");
  if (encoding === "quoted-printable") {
    const bytes = body
      .replace(/=\r\n/g, "")
      .replace(/=([0-9A-F]{2})/gi, (_m, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));
    return Buffer.from(bytes, "latin1").toString("utf8");
  }
  return body;
}

/** 从信里取出 6 位验证码。 */
export function resetCodeFrom(mail: ReceivedMail): string {
  const match = mailBody(mail.raw).match(/验证码是 (\d{6})/);
  if (!match?.[1]) throw new Error(`信里没有验证码：${mailBody(mail.raw)}`);
  return match[1];
}

/** 解开信头里 RFC 2047 编码的词（=?UTF-8?B?…?= 或 =?UTF-8?Q?…?=），相邻的编码词之间的空白去掉。 */
export function decodeHeaderWords(value: string): string {
  return value
    .replace(/(\?=)\s+(=\?)/g, "$1$2")
    .replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g, (_m, _charset: string, kind: string, text: string) => {
      if (kind.toUpperCase() === "B") return Buffer.from(text, "base64").toString("utf8");
      const bytes = text
        .replace(/_/g, " ")
        .replace(/=([0-9A-F]{2})/gi, (_x, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));
      return Buffer.from(bytes, "latin1").toString("utf8");
    });
}
