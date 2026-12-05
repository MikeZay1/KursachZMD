import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { buildSchema, graphql, GraphQLError } from 'graphql';
import { application, serve, request, AppError, operationId } from './http.js';

const app = application();
const inventory = process.env.INVENTORY_URL;
const logistics = process.env.LOGISTICS_URL;
const schema = buildSchema(await readFile(new URL('./schema.graphql', import.meta.url), 'utf8'));
const send = (base, path, payload) => request(base, path, payload, 7000);
const rootValue = {
  items: () => send(inventory, '/items'),
  movements: () => send(inventory, '/movements'),
  shipments: () => send(logistics, '/shipments'),
  createItem: ({input}) => send(inventory, '/items', input),
  receiveStock: ({input}) => send(inventory, '/receipts', input),
  createShipment: ({input}) => send(logistics, '/shipments', input),
  dispatchShipment: ({id}) => send(logistics, '/shipments/' + operationId(id) + '/dispatch', {}),
  deliverShipment: ({id}) => send(logistics, '/shipments/' + operationId(id) + '/deliver', {})
};

app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'");
  next();
});
app.get('/health', async (req, res) => {
  await Promise.all([request(inventory, '/health'), request(logistics, '/health')]);
  res.json({ok: true});
});
app.post('/graphql', async (req, res) => {
  const {query, variables, operationName} = req.body ?? {};
  if (!req.is('application/json') || typeof query !== 'string' || query.length > 8000 ||
      (variables != null && (typeof variables !== 'object' || Array.isArray(variables))) ||
      (operationName != null && typeof operationName !== 'string')) {
    return res.status(400).json({errors: [{message: 'Ожидается запрос GraphQL в формате JSON',
      extensions: {code: 'BAD_INPUT'}}]});
  }
  const result = await graphql({schema, source: query, rootValue, variableValues: variables, operationName,
    async fieldResolver(source, args, context, info) {
      try {
        const value = source?.[info.fieldName];
        return typeof value === 'function' ? await value(args, context, info) : value;
      } catch (error) {
        if (error instanceof AppError) throw new GraphQLError(error.message, {extensions: {code: error.code}});
        console.error(error);
        throw new GraphQLError('Ошибка выполнения операции', {extensions: {code: 'INTERNAL'}});
      }
    }});
  res.set('Cache-Control', 'no-store').json(result);
});
app.use(express.static(fileURLToPath(new URL('../web/', import.meta.url))));
serve(app);
