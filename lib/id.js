// id.js — tiny id + time helpers (zero deps)
import crypto from 'node:crypto';

export function id(prefix) {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

export function token(bytes = 24) {
  return crypto.randomBytes(bytes).toString('hex');
}

export function now() {
  return new Date().toISOString();
}

export function slugify(name) {
  const s = String(name || '')
    .trim()
    .replace(/[^A-Za-z0-9]+/g, ' ')
    .split(' ')
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join('');
  return s.length ? s : 'ForgeProject';
}

export function hex32() {
  return crypto.randomBytes(16).toString('hex').toUpperCase();
}
