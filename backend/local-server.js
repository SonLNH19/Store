const { app } = require('./app');
const { migrate } = require('./db');
const { seed } = require('./seed');

const PORT = Number(process.env.PORT) || 5000;

(async () => {
  await migrate();
  if (process.env.SEED !== 'false') await seed();
  app.listen(PORT, () => console.log(`Thread Theory API listening on http://localhost:${PORT}`));
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
