import express from 'express';
import { MongoClient } from 'mongodb';

export class AppError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function application() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({limit: '24kb'}));
  return app;
}

export function serve(app) {
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err instanceof AppError) return res.status(err.status).json({code: err.code, message: err.message});
    if (err.status === 400 || err.status === 413) {
      return res.status(err.status).json({code: 'BAD_INPUT', message: 'Некорректное тело запроса'});
    }
    console.error(err);
    res.status(503).json({code: 'UNAVAILABLE', message: 'Сервис временно недоступен'});
  });
  const server = app.listen(Number(process.env.PORT ?? 3000), '0.0.0.0');
  return server;
}

export async function connect(app) {
  const mongo = new MongoClient(process.env.MONGO_URL, {serverSelectionTimeoutMS: 2000});
  await mongo.connect();
  const db = mongo.db();
  app.get('/health', async (req, res) => {
    await db.command({ping: 1});
    res.json({ok: true});
  });
  return db;
}

export async function request(base, path, payload, timeout = 3500) {
  let response;
  try {
    response = await fetch(new URL(path, base), {
      method: payload === undefined ? 'GET' : 'POST',
      headers: {'Content-Type': 'application/json'},
      body: payload === undefined ? undefined : JSON.stringify(payload),
      signal: AbortSignal.timeout(timeout)
    });
  } catch {
    throw new AppError(503, 'UNAVAILABLE', 'Связанный сервис временно недоступен');
  }
  const value = await response.json().catch(() => null);
  if (!response.ok || value === null) {
    throw new AppError(response.status >= 400 ? response.status : 503,
      value?.code ?? 'UNAVAILABLE', value?.message ?? 'Связанный сервис временно недоступен');
  }
  return value;
}

export function trimmed(value, label, max) {
  if (typeof value !== 'string' || value.trim().length === 0 || value.trim().length > max) {
    throw new AppError(400, 'BAD_INPUT', label + ' — от 1 до ' + max + ' символов');
  }
  return value.trim();
}

export function code(value, label) {
  const normalized = trimmed(value, label, 32).toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9_-]*$/.test(normalized)) {
    throw new AppError(400, 'BAD_INPUT', label + ' допускает латинские буквы, цифры, дефис и знак подчёркивания');
  }
  return normalized;
}

export function quantity(value, min = 1, max = 1000000) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new AppError(400, 'BAD_INPUT', 'Количество — целое число от ' + min + ' до ' + max);
  }
  return value;
}

export function operationId(value) {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)) {
    throw new AppError(400, 'BAD_INPUT', 'Некорректный идентификатор операции');
  }
  return value.toLowerCase();
}
