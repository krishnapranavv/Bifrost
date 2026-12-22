import { timingSafeEqual } from 'node:crypto';

// Local development format: owner:token,owner:token
export function tokenResolver(config = '') {
  const owners = new Map<string, string>();
  for (const entry of config ? config.split(',') : []) {
    const match = /^([a-zA-Z0-9_-]{1,64}):([a-f0-9]{64})$/.exec(entry);
    if (!match || owners.has(match[1]) || [...owners.values()].includes(match[2])) {
      throw new Error('Invalid or duplicate BIFROST_TOKENS entry');
    }
    owners.set(match[1], match[2]);
  }

  return (header?: string) => {
    const token = /^Bearer ([a-f0-9]{64})$/i.exec(header ?? '')?.[1];
    if (!token) return;
    for (const [owner, secret] of owners) {
      if (timingSafeEqual(Buffer.from(token), Buffer.from(secret))) return owner;
    }
  };
}
