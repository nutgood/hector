import { defaultEnv, run } from './cli';

const controller = new AbortController();
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => controller.abort());

process.exit(await run(process.argv.slice(2), defaultEnv(controller.signal)));
