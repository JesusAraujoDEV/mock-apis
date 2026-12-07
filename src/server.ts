import Fastify from 'fastify';
import { config } from './config/env';
import { closePool, query } from './config/database';
import { catchAllHandler } from './handlers/catchall.handler';
import { healthHandler } from './handlers/health.handler';
import { clearMatcherCache } from './services/endpoint.service';
import {
  listEndpoints,
  getEndpoint,
  createEndpoint,
  updateEndpoint,
  deleteEndpoint,
  testEndpoint,
} from './handlers/crud.handler';

const fastify = Fastify({
  logger: {
    level: config.log.level,
    transport:
      process.env.NODE_ENV !== 'production'
        ? { target: 'pino-pretty', options: { colorize: true } }
        : undefined,
  },
  trustProxy: true,
});

// --- CORS para desarrollo local ---
fastify.addHook('onRequest', async (request, reply) => {
  reply.header('Access-Control-Allow-Origin', '*');
  reply.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  reply.header('Access-Control-Allow-Headers', 'Content-Type');

  if (request.method === 'OPTIONS') {
    reply.status(204).send();
  }
});

// --- Rutas de sistema ---
fastify.get('/_system/health', healthHandler);

fastify.post('/_system/cache/clear', async (_request, reply) => {
  clearMatcherCache();
  reply.send({ message: 'Matcher cache cleared', timestamp: new Date().toISOString() });
});

// --- CRUD de endpoints ---
fastify.get('/_system/endpoints', listEndpoints);
fastify.get('/_system/endpoints/:id', getEndpoint);
fastify.post('/_system/endpoints', createEndpoint);
fastify.put('/_system/endpoints/:id', updateEndpoint);
fastify.delete('/_system/endpoints/:id', deleteEndpoint);
fastify.post('/_system/endpoints/:id/test', testEndpoint);

// --- Catch-all: intercepta TODO lo que no sea /_system ---
fastify.all('*', catchAllHandler);

// --- Graceful Shutdown ---
const shutdown = async (signal: string) => {
  fastify.log.info(`Received ${signal}. Shutting down gracefully...`);
  await fastify.close();
  await closePool();
  process.exit(0);
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

// --- Arranque ---
// El índice viejo incluía response_body y Postgres rechaza filas de índice de más de ~2,7 KB,
// así que ningún endpoint podía tener una respuesta grande. Idempotente: corre en cada arranque.
async function fixLookupIndex(): Promise<void> {
  await query('DROP INDEX IF EXISTS idx_endpoints_active_lookup');
  await query(`CREATE INDEX IF NOT EXISTS idx_endpoints_active_lookup_v2
    ON endpoints (path, method) INCLUDE (id, response_type, status_code) WHERE is_active = true`);
}

async function start(): Promise<void> {
  try {
    await fixLookupIndex().catch((err) => fastify.log.warn({ err }, 'No se pudo corregir el índice de búsqueda'));
    await fastify.listen({ port: config.server.port, host: config.server.host });
    fastify.log.info(
      `Mock Engine running on http://${config.server.host}:${config.server.port}`
    );
  } catch (err) {
    fastify.log.error(err);
    process.exit(1);
  }
}

start();
