// CLI entry for the offline mock gateway: `npm --prefix server run mock -- --scenario normal --seed 1`.
// Options come from flags or MOCK_SCENARIO / MOCK_SEED / MOCK_PORT; reserved ports are refused before
// anything binds. No PID file and no child process.
import { parseMockOptions } from './options.js';
import { startMock } from './server.js';

let parsed: ReturnType<typeof parseMockOptions>;
try {
  parsed = parseMockOptions(process.argv.slice(2), process.env);
} catch (err) {
  process.stderr.write(`mock gateway: ${(err as Error).message}\n`);
  process.exit(2);
}

if (parsed.kind === 'help') {
  process.stdout.write(`${parsed.text}\n`);
  process.exit(0);
}

const { scenario, seed, port } = parsed;
let handle: Awaited<ReturnType<typeof startMock>>;
try {
  handle = await startMock({ port, scenario, seed });
} catch (err) {
  const code = (err as NodeJS.ErrnoException).code;
  process.stderr.write(`mock gateway: could not start on 127.0.0.1:${port} (${code ?? (err as Error).message})\n`);
  process.exit(1);
}
console.log(`mock gateway: ${handle.url} ws://127.0.0.1:${handle.port}/ws scenario=${scenario} seed=${seed}`);

let stopping = false;
const stop = () => {
  if (stopping) return;
  stopping = true;
  // Fallback: never hang on shutdown.
  setTimeout(() => process.exit(0), 2000).unref();
  void handle.close().then(() => process.exit(0));
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
