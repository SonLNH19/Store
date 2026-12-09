// Runs the API on the test DB so c8 can measure which lines of app.js a Postman run executes.
//   npm run postman:coverage   → runs the collection with newman, then prints coverage
//   npm run postman:manual     → keeps the API up; run the collection in Postman, then press Enter
process.env.DATABASE_URL ||= 'postgres://thread:thread@localhost:5434/thread_test';
process.env.JWT_SECRET ||= 'test-secret';
const PORT = Number(process.env.PORT) || 5011;

const path = require('path');
const readline = require('readline');
const { spawn } = require('child_process');
const { pool, migrate, assertTestDatabase } = require('../db');
const { seed } = require('../seed');
const { app } = require('../app');

const POSTMAN = path.join(__dirname, '..', '..', 'tests', 'postman');

(async () => {
  assertTestDatabase();
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
  await migrate();
  await seed();
  const server = await new Promise((ok) => { const s = app.listen(PORT, () => ok(s)); });
  console.log(`API test đang chạy ở http://localhost:${PORT} (DB đã reset)`);

  let code = 0;
  if (process.argv.includes('--manual')) {
    const rl = readline.createInterface({ input: process.stdin });
    console.log('Chạy collection trong Postman, xong thì nhấn Enter ở đây để xem độ phủ…');
    await new Promise((ok) => rl.once('line', ok));
    rl.close();
  } else {
    const newman = path.join(__dirname, '..', 'node_modules', '.bin', process.platform === 'win32' ? 'newman.cmd' : 'newman');
    // Async spawn: the API lives in this process, so blocking here would starve its requests.
    const child = spawn(`"${newman}"`, ['run', `"${path.join(POSTMAN, 'thread-theory-whitebox-cart.postman_collection.json')}"`,
      '-e', `"${path.join(POSTMAN, 'thread-theory-test.postman_environment.json')}"`, '--env-var', `baseUrl=http://localhost:${PORT}`], { stdio: 'inherit', shell: true });
    code = await new Promise((ok) => child.on('exit', (c) => ok(c ?? 1)));
  }
  server.close();
  await pool.end();
  process.exit(code); // normal exit so V8 flushes coverage for c8
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
