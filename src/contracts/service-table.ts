/**
 * Office of Equity Open Notebook — Service Table Contract & Utilities
 */

import {
  ServiceTable,
  ServiceDefinition,
  ServicePorts,
  BackendEnvironment,
} from '../types';

export const DEFAULT_PORTS: ServicePorts = Object.freeze({
  surreal: 8000,
  api: 5055,
  frontend: 8502,
});

export const SERVICE_TABLE: ServiceTable = Object.freeze({
  version: '1.0.0',
  defaultPorts: DEFAULT_PORTS,
  services: [
    {
      name: 'surrealdb',
      command: 'surreal',
      // The root credentials are *not* passed on the command line. SurrealDB
      // reads them from `SURREAL_USER` / `SURREAL_PASS`, so they never show
      // up in a process listing.
      args: ['start', '--log', 'info', '--bind', '127.0.0.1:8000'],
      readinessPolicy: {
        type: 'http' as const,
        port: DEFAULT_PORTS.surreal,
        httpUrl: `http://127.0.0.1:${DEFAULT_PORTS.surreal}/health`,
        timeoutMs: 60000,
        label: 'SurrealDB',
      },
    },
    {
      name: 'api',
      command: 'python',
      args: ['-m', 'uvicorn', 'api.main:app', '--host', '127.0.0.1', '--port', '5055'],
      readinessPolicy: {
        type: 'http' as const,
        port: DEFAULT_PORTS.api,
        httpUrl: `http://127.0.0.1:${DEFAULT_PORTS.api}/`,
        timeoutMs: 120000,
        label: 'API',
      },
    },
    {
      name: 'worker',
      command: 'python',
      args: ['-m', 'surreal_commands.cli.worker', '--import-modules', 'commands', '--max-tasks', '5'],
      readinessPolicy: {
        type: 'process' as const,
      },
    },
  ],
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPort(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 65535;
}

function isEnvironment(value: unknown): value is Record<string, string | undefined> {
  return isRecord(value) && Object.values(value).every(v => v === undefined || typeof v === 'string');
}

function isReadinessPolicy(value: unknown): value is NonNullable<ServiceDefinition['readinessPolicy']> {
  if (!isRecord(value)) return false;
  const { type, port, httpUrl, httpStatusExpected, timeoutMs, label } = value;
  return (type === 'http' || type === 'port' || type === 'process' || type === 'none')
    && (port === undefined || isPort(port))
    && (httpUrl === undefined || typeof httpUrl === 'string')
    && (httpStatusExpected === undefined || httpStatusExpected === '2xx' ||
      (typeof httpStatusExpected === 'number' && Number.isInteger(httpStatusExpected) &&
        httpStatusExpected >= 100 && httpStatusExpected <= 599))
    && (timeoutMs === undefined || (typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs >= 0))
    && (label === undefined || typeof label === 'string');
}

export function validateServiceDefinition(def: unknown): ServiceDefinition {
  if (typeof def !== 'object' || def === null) {
    throw new TypeError('ServiceDefinition must be an object');
  }
  const d = def as Record<string, unknown>;
  if (typeof d['name'] !== 'string' || d['name'].trim() === '') {
    throw new TypeError('ServiceDefinition.name must be a non-empty string');
  }
  if (typeof d['command'] !== 'string' || d['command'].trim() === '') {
    throw new TypeError('ServiceDefinition.command must be a non-empty string');
  }
  if (!Array.isArray(d['args']) || !d['args'].every((a) => typeof a === 'string')) {
    throw new TypeError('ServiceDefinition.args must be an array of strings');
  }
  const { env, cwd, readinessPolicy } = d;
  if (env !== undefined && !isEnvironment(env)) throw new TypeError('Invalid service environment');
  if (cwd !== undefined && typeof cwd !== 'string') throw new TypeError('Invalid service cwd');
  if (readinessPolicy !== undefined && !isReadinessPolicy(readinessPolicy)) {
    throw new TypeError('Invalid service readiness policy');
  }
  return { name: d['name'], command: d['command'], args: d['args'], cwd, env, readinessPolicy };
}

export function validateServiceTable(table: unknown): ServiceTable {
  if (typeof table !== 'object' || table === null) {
    throw new TypeError('ServiceTable must be an object');
  }
  const t = table as Record<string, unknown>;
  if (typeof t['version'] !== 'string') {
    throw new TypeError('ServiceTable.version must be a string');
  }
  const ports = t['defaultPorts'];
  if (!isRecord(ports) || !isPort(ports.surreal) || !isPort(ports.api) || !isPort(ports.frontend)) {
    throw new TypeError('ServiceTable.defaultPorts must specify valid surreal, api and frontend ports');
  }
  if (!Array.isArray(t['services'])) {
    throw new TypeError('ServiceTable.services must be an array');
  }

  const validatedServices = t['services'].map((s) => validateServiceDefinition(s));

  return {
    version: t['version'],
    defaultPorts: { surreal: ports.surreal, api: ports.api, frontend: ports.frontend },
    services: validatedServices,
  };
}

export function createBackendEnvironment(params: {
  backendPath: string;
  dataFolder: string;
  encryptionKey: string;
  tiktokenCache: string;
  apiPort?: number | undefined;
  enableDocling?: boolean | string | undefined;
  existingEnv?: Record<string, string | undefined> | undefined;
  /**
   * The resolved SurrealDB credentials for this install.
   *
   * Required, and never defaulted. Every launcher resolves real credentials
   * through `scripts/lib/credentials.js`; defaulting to the legacy `root`
   * password here would silently reopen the lockout the credential contract
   * exists to prevent.
   */
  credentials: { user: string; password: string };
}): BackendEnvironment {
  const {
    backendPath,
    dataFolder,
    encryptionKey,
    tiktokenCache,
    apiPort = DEFAULT_PORTS.api,
    enableDocling = process.env['OPEN_NOTEBOOK_ENABLE_DOCLING'] ?? 'true',
    existingEnv = process.env,
    credentials,
  } = params;

  if (!credentials || !credentials.user || !credentials.password) {
    throw new Error(
      'createBackendEnvironment requires resolved database credentials; ' +
        'pass the result of resolveDatabaseCredentials()'
    );
  }
  const surrealUser = credentials.user;
  const surrealPassword = credentials.password;

  const doclingValue =
    typeof enableDocling === 'boolean'
      ? (enableDocling ? 'true' : 'false')
      : String(enableDocling);

  return {
    ...existingEnv,
    PYTHONPATH: backendPath,
    PYTHONUNBUFFERED: '1',
    PYTHONUTF8: '1',
    DATA_FOLDER: dataFolder,
    SURREAL_URL: 'ws://127.0.0.1:8000/rpc',
    SURREAL_USER: surrealUser,
    SURREAL_PASSWORD: surrealPassword,
    SURREAL_PASS: surrealPassword,
    SURREAL_NAMESPACE: 'open_notebook',
    SURREAL_DATABASE: 'open_notebook',
    OPEN_NOTEBOOK_ENCRYPTION_KEY: encryptionKey,
    OPEN_NOTEBOOK_ENABLE_DOCLING: doclingValue,
    TIKTOKEN_CACHE_DIR: tiktokenCache,
    API_HOST: '127.0.0.1',
    API_PORT: String(apiPort),
  };
}
