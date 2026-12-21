export function parsePort(value = '8080'): number {
  const port = Number(value);
  if (!/^\d+$/.test(value) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer between 1 and 65535');
  }
  return port;
}

export function readConfig(env: NodeJS.ProcessEnv) {
  const password = env.POSTGRES_PASSWORD;
  if (!password?.trim()) throw new Error('POSTGRES_PASSWORD is required');
  return {
    port: parsePort(env.PORT),
    database: {
      host: 'postgres', port: 5432, database: 'bifrost', user: 'bifrost',
      password, max: 10, connectionTimeoutMillis: 1500, query_timeout: 2000,
    },
  };
}
