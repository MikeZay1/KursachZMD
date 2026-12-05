import { application, connect, serve, request, AppError, code, trimmed, quantity, operationId } from './http.js';

const app = application();
const db = await connect(app);
const shipments = db.collection('shipments');
await shipments.createIndex({createdAt: -1, _id: 1});
const inventory = process.env.INVENTORY_URL;

function output({_id, ...shipment}) {
  return {id: _id, ...shipment};
}

async function get(id) {
  const shipment = await shipments.findOne({_id: id});
  if (!shipment) throw new AppError(404, 'NOT_FOUND', 'Отгрузка не найдена');
  return shipment;
}

async function create(input) {
  const _id = operationId(input?.operationId);
  const fields = {warehouse: code(input.warehouse, 'Код склада'), sku: code(input.sku, 'Артикул'),
    quantity: quantity(input.quantity), recipient: trimmed(input.recipient, 'Получатель', 100),
    destination: trimmed(input.destination, 'Пункт назначения', 160)};
  const existing = await shipments.findOne({_id});
  if (!existing) await request(inventory, '/items/' + fields.warehouse + '/' + fields.sku);
  const row = existing ?? await shipments.findOneAndUpdate({_id}, {$setOnInsert: {
    ...fields, status: 'DRAFT', createdAt: new Date().toISOString(), dispatchedAt: null, deliveredAt: null
  }}, {upsert: true, returnDocument: 'after'}).catch(error => {
    if (error.code === 11000) return get(_id);
    throw error;
  });
  if (Object.entries(fields).some(([field, value]) => row[field] !== value)) {
    throw new AppError(409, 'KEY_CONFLICT', 'Идентификатор уже использован для другой отгрузки');
  }
  return output(row);
}

async function dispatch(id) {
  const current = await shipments.findOneAndUpdate({_id: id, status: 'DRAFT'},
    {$set: {status: 'DISPATCHING'}}, {returnDocument: 'after'}) ?? await get(id);
  if (current.status === 'DISPATCHED' || current.status === 'DELIVERED') return output(current);

  // The pending state survives timeouts and restarts. Every retry uses the same stock operation ID.
  await request(inventory, '/issues', {operationId: id, warehouse: current.warehouse, sku: current.sku,
    quantity: current.quantity});
  const sent = await shipments.findOneAndUpdate({_id: id, status: 'DISPATCHING'},
    {$set: {status: 'DISPATCHED', dispatchedAt: new Date().toISOString()}}, {returnDocument: 'after'});
  return output(sent ?? await get(id));
}

async function deliver(id) {
  const result = await shipments.findOneAndUpdate({_id: id, status: 'DISPATCHED'},
    {$set: {status: 'DELIVERED', deliveredAt: new Date().toISOString()}}, {returnDocument: 'after'});
  const row = result ?? await get(id);
  if (row.status !== 'DELIVERED') throw new AppError(409, 'BAD_STATUS', 'Сначала отправьте отгрузку');
  return output(row);
}

app.get('/shipments', async (req, res) => {
  const rows = await shipments.find({}).sort({createdAt: -1, _id: 1}).limit(200).toArray();
  res.json(rows.map(output));
});
app.post('/shipments', async (req, res) => res.status(201).json(await create(req.body)));
app.post('/shipments/:id/dispatch', async (req, res) => res.json(await dispatch(operationId(req.params.id))));
app.post('/shipments/:id/deliver', async (req, res) => res.json(await deliver(operationId(req.params.id))));

if (process.env.DEMO_SEED === '1') {
  await shipments.updateOne({_id: '00000000-0000-4000-8000-000000000101'}, {$setOnInsert: {
    warehouse: 'MSK', sku: 'BOX-40', quantity: 24, recipient: 'Магазин «Линия»',
    destination: 'Москва', status: 'DRAFT', createdAt: new Date().toISOString(),
    dispatchedAt: null, deliveredAt: null
  }}, {upsert: true});
}
serve(app);
