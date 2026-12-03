import {createHash, randomUUID} from 'node:crypto';
import {readFile, writeFile, rename, unlink} from 'node:fs/promises';

export const digest = value => createHash('sha256').update(value).digest('hex');

export async function readRecord(path) {
  try { return JSON.parse(await readFile(path, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

export async function saveRecord(path, value) {
  const temp = path + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temp, JSON.stringify(value), {mode: 0o600, flag: 'wx', flush: true});
    await rename(temp, path);
  } finally {
    await unlink(temp).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
}

// All account writers run in one app process on the persistent volume.
export function serialByKey() {
  const pending = new Map();
  return function run(key, operation) {
    const next = (pending.get(key) ?? Promise.resolve()).catch(() => {}).then(operation);
    pending.set(key, next);
    return next.finally(() => { if (pending.get(key) === next) pending.delete(key); });
  };
}

export class RequestError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export async function rawBody(req, limit) {
  const chunks = []; let size = 0;
  for await (const chunk of req) {
    const bytes = Buffer.from(chunk);
    size += bytes.length;
    if (size > limit) throw new RequestError(413, 'Request is too large.');
    chunks.push(bytes);
  }
  return Buffer.concat(chunks);
}

export async function readForm(req) {
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json')
    throw new RequestError(415, 'Send a JSON request.');
  try {
    const value = JSON.parse(await rawBody(req, 50000));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new SyntaxError();
    return value;
  } catch (error) {
    if (error instanceof SyntaxError) throw new RequestError(400, 'Invalid request.');
    throw error;
  }
}
