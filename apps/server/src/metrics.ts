import client from 'prom-client';

export const registry = new client.Registry();
client.collectDefaultMetrics({ register: registry });

export const httpDuration = new client.Histogram({
  name: 'atoms_http_request_duration_seconds',
  help: 'HTTP request duration',
  labelNames: ['route', 'method', 'status'],
  buckets: [0.01, 0.05, 0.1, 0.3, 1, 3, 10],
  registers: [registry]
});

export const socketConnections = new client.Gauge({
  name: 'atoms_socket_connections',
  help: 'Active socket.io connections',
  registers: [registry]
});

export const roundsActive = new client.Gauge({
  name: 'atoms_rounds_active',
  help: 'Active agent rounds',
  registers: [registry]
});

export const ledgerWrites = new client.Counter({
  name: 'atoms_ledger_writes_total',
  help: 'Ledger entries appended',
  registers: [registry]
});

export const queueJobs = new client.Gauge({
  name: 'atoms_queue_jobs',
  help: 'BullMQ job counts by queue and state',
  labelNames: ['queue', 'state'],
  registers: [registry]
});