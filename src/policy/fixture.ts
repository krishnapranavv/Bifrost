// The only executable action is the fixed, digest-checked CSV fixture.
// Policy overrides can lower the host ceilings but cannot increase them.
export const ceilings = Object.freeze({
  cpuMillis: 500, memoryMiB: 128, processes: 32, outputBytes: 65536
});
export type Limits = Record<keyof typeof ceilings, number>;

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function parsePolicy(value: unknown) {
  if (!record(value) || value.default !== 'deny') return;
  if (Object.keys(value).some(k => !['default', 'fixture', 'limits', 'artifacts'].includes(k))) return;
  if ('fixture' in value && value.fixture !== 'csv') return;
  if ('artifacts' in value && (value.artifacts !== 'sales-summary' || value.fixture !== 'csv')) return;
  const limits: Limits = { ...ceilings };
  if ('limits' in value) {
    if (!record(value.limits)) return;
    for (const [key, n] of Object.entries(value.limits)) {
      if (!Object.hasOwn(ceilings, key)) return;
      const field = key as keyof Limits;
      if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > ceilings[field]) return;
      limits[field] = n;
    }
  }
  return { ...(value.artifacts ? { artifacts: true } : {}), allowsCsv: value.fixture === 'csv', limits };
}
