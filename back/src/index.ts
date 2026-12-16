import { createApp } from './app';

async function main() {
  const context = await createApp();
  const url = await context.listen();
  console.log(`[server] Poker Hall server listening on ${url}`);

  const shutdown = async () => {
    console.log('[server] shutting down...');
    await context.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[server] failed to start', err);
  process.exit(1);
});
