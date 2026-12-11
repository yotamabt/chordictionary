// Entry point: connect to MongoDB and start the server.
//   MONGO_URL   (default mongodb://127.0.0.1:27017)
//   MONGO_DB    (default chordictionary)
//   PORT        (default 8080)   HOST (default 127.0.0.1)
//   PUBLIC_URL  base URL used in share links and MCP results (default http://localhost:PORT)
//   TRUST_PROXY 1 when running behind a reverse proxy (rate limits then use X-Forwarded-For)
//   LOG_LEVEL   fastify log level (default warn)
import { MongoClient } from 'mongodb';
import { buildApp } from './app.js';

const port = Number(process.env.PORT ?? 8080);
const host = process.env.HOST || '127.0.0.1';
const mongoUrl = process.env.MONGO_URL || 'mongodb://127.0.0.1:27017';

const client = new MongoClient(mongoUrl, { serverSelectionTimeoutMS: 5000 });
try {
  await client.connect();
} catch (e) {
  console.error(`Could not connect to MongoDB at ${mongoUrl}.\nStart it with: npm run db\n(${e.message})`);
  process.exit(1);
}
const db = client.db(process.env.MONGO_DB || 'chordictionary');

let publicUrl = (process.env.PUBLIC_URL || '').replace(/\/$/, '');
const trustProxy = ['1', 'true', 'yes'].includes(String(process.env.TRUST_PROXY).toLowerCase());
const app = await buildApp({
  db, publicUrl: publicUrl || `http://localhost:${port}`, trustProxy, logger: { level: process.env.LOG_LEVEL || 'warn' },
});
await app.listen({ port, host });
const actual = app.server.address().port;
if (!publicUrl) publicUrl = `http://localhost:${actual}`;
console.log(`Chordictionary running at http://localhost:${actual}`);
console.log(`MCP endpoint: ${publicUrl}/mcp`);

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => {
    await app.close();
    await client.close();
    process.exit(0);
  });
}
