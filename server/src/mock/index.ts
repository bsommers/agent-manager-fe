// CLI entry for the offline mock gateway: `npm --prefix server run mock -- --port 18190`.
import { startMock } from './server.js';

function flag(name: string): string | undefined {
  const argv = process.argv.slice(2);
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
}

const port = Number(flag('port') ?? 18190);
const scenario = flag('scenario') ?? 'normal';
const seed = Number(flag('seed') ?? 1);

const handle = await startMock({ port, scenario, seed });
console.log(`mock gateway: ${handle.url} ws://127.0.0.1:${handle.port}/ws scenario=${scenario} seed=${seed}`);

const stop = () => {
  void handle.close().then(() => process.exit(0));
};
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
