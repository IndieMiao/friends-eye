export interface ServerConfig {
  host: string;
  port: number;
  databasePath: string;
}

/** 默认只监听本机回环地址；要让局域网里的手机访问时再显式设置 HOST。 */
export const DEFAULT_HOST = "127.0.0.1";
export const DEFAULT_PORT = 3000;
/** 相对后端的工作目录；data/ 已写进 .gitignore。 */
export const DEFAULT_DATABASE_PATH = "data/friends-eye.db";

export function readConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const port = env.PORT === undefined || env.PORT === "" ? DEFAULT_PORT : Number(env.PORT);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`PORT 必须是 0 到 65535 之间的整数，当前是 ${env.PORT}`);
  }
  return {
    host: env.HOST || DEFAULT_HOST,
    port,
    databasePath: env.DATABASE_PATH || DEFAULT_DATABASE_PATH,
  };
}
