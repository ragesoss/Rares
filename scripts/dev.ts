/** For working on the game: the server, restarting on changes, with Vite in front of it. */
import { type ChildProcess, spawn } from 'node:child_process';

const API_PORT = process.env.API_PORT ?? '8787';
const run = (args: string[], env: Record<string, string>): ChildProcess =>
  spawn(process.execPath, args, { stdio: 'inherit', env: { ...process.env, ...env } });

const running = [
  run(['--disable-warning=ExperimentalWarning', '--watch', 'src/server/main.ts'], {
    PORT: API_PORT, ADMIN_TOKEN: process.env.ADMIN_TOKEN ?? 'dev',
  }),
  run(['node_modules/vite/bin/vite.js'], { API_PORT }),
];
const stop = () => running.forEach((child) => child.kill());
for (const child of running) child.once('exit', stop);
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
