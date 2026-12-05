import { application, connect, serve, AppError, code, trimmed, quantity, operationId } from './http.js';

const app = application();
const db = await connect(app);
const stock = db.collection('stock');
await stock.createIndex({warehouse: 1, sku: 1}, {unique: true});

function stockKey(input) {
  const warehouse = code(input?.warehouse, 'Код склада');
  const sku = code(input?.sku, 'Артикул');
  return {_id: warehouse + '/' + sku, warehouse, sku};
}

function product(document) {
  const {_id, warehouse, sku, name, onHand, reorderPoint} = document;
  return {id: _id, warehouse, sku, name, onHand, reorderPoint, low: onHand <= reorderPoint};
}

async function createItem(input) {
  const row = {...stockKey(input), name: trimmed(input.name, 'Название', 100),
    onHand: 0, reorderPoint: quantity(input.reorderPoint, 0), movements: []};
  try {
    await stock.insertOne(row);
  } catch (error) {
    if (error.code === 11000) throw new AppError(409, 'DUPLICATE', 'Такой артикул уже есть на складе');
    throw error;
  }
  return product(row);
}

async function move(input, kind) {
  const {_id} = stockKey(input);
  const amount = quantity(input.quantity);
  const id = operationId(input.operationId);
  const delta = kind === 'ISSUE' ? -amount : amount;
  const entry = {id, kind, delta, at: new Date().toISOString()};
  const filter = {_id, 'movements.id': {$ne: id}, 'movements.4999': {$exists: false},
    onHand: delta < 0 ? {$gte: amount} : {$lte: 1000000 - amount}};
  const row = await stock.findOneAndUpdate(filter, {$inc: {onHand: delta}, $push: {movements: entry}},
    {returnDocument: 'after', projection: {movements: 0}});
  if (row) return product(row);

  const current = await stock.findOne({_id});
  if (!current) throw new AppError(404, 'NOT_FOUND', 'Товар на этом складе не найден');
  const prior = current.movements.find(movement => movement.id === id);
  if (prior?.kind === kind && prior.delta === delta) return product(current);
  if (prior) throw new AppError(409, 'KEY_CONFLICT', 'Идентификатор уже использован для другого движения');
  if (current.movements.length >= 5000) throw new AppError(409, 'LIMIT', 'Достигнут предел журнала позиции');
  if (delta < 0 && current.onHand < amount) throw new AppError(409, 'INSUFFICIENT_STOCK', 'Недостаточно товара для отгрузки');
  if (delta > 0 && current.onHand + amount > 1000000) throw new AppError(409, 'LIMIT', 'Достигнут предел остатка');
  throw new AppError(409, 'RETRY', 'Остаток изменился во время операции. Повторите запрос');
}

app.get('/items', async (req, res) => {
  const documents = await stock.find({}, {projection: {movements: 0}})
    .sort({warehouse: 1, sku: 1}).limit(1000).toArray();
  res.json(documents.map(product));
});
app.get('/items/:warehouse/:sku', async (req, res) => {
  const row = await stock.findOne({_id: stockKey(req.params)._id}, {projection: {movements: 0}});
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Товар на этом складе не найден');
  res.json(product(row));
});
app.get('/movements', async (req, res) => {
  const result = await stock.aggregate([
    {$unwind: '$movements'}, {$sort: {'movements.at': -1, 'movements.id': 1}}, {$limit: 100},
    {$project: {_id: 0, warehouse: 1, sku: 1, id: '$movements.id', kind: '$movements.kind',
      delta: '$movements.delta', at: '$movements.at'}}
  ]).toArray();
  res.json(result);
});
app.post('/items', async (req, res) => res.status(201).json(await createItem(req.body)));
app.post('/receipts', async (req, res) => res.json(await move(req.body, 'RECEIPT')));
app.post('/issues', async (req, res) => res.json(await move(req.body, 'ISSUE')));

if (process.env.DEMO_SEED === '1') {
  const samples = [
    ['MSK', 'BOX-40', 'Коробка 40 × 30 см', 128, 30],
    ['MSK', 'TAPE-50', 'Упаковочная лента', 18, 20],
    ['MSK', 'FILM-20', 'Стрейч-плёнка', 64, 15],
    ['SPB', 'BOX-40', 'Коробка 40 × 30 см', 42, 12],
    ['SPB', 'LABEL-01', 'Термоэтикетки', 7, 10]
  ];
  for (const [index, [warehouse, sku, name, onHand, reorderPoint]] of samples.entries()) {
    const key = stockKey({warehouse, sku});
    const movement = {id: '00000000-0000-4000-8000-' + String(index + 1).padStart(12, '0'),
      kind: 'RECEIPT', delta: onHand, at: new Date().toISOString()};
    await stock.updateOne({_id: key._id},
      {$setOnInsert: {...key, name, onHand, reorderPoint, movements: [movement]}}, {upsert: true});
  }
}

serve(app);
