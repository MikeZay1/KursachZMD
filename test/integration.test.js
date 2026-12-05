import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';

const base = process.env.BASE_URL ?? 'http://127.0.0.1:8080';
async function query(source, variables) {
  const reply = await fetch(base + '/graphql', {method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({query: source, variables}), signal: AbortSignal.timeout(10000)});
  assert.equal(reply.status, 200);
  return reply.json();
}

async function call(action, type, input, fields) {
  const arg = type === 'ID' ? 'id' : 'input';
  const reply = await query('mutation($arg:' + type + '!){' + action + '(' + arg + ':$arg){' + fields + '}}',
    {arg: input});
  return reply.errors?.[0] ?? reply.data[action];
}

const item = input => call('createItem', 'ItemInput', input, 'id onHand low');
const receive = input => call('receiveStock', 'ReceiptInput', input, 'onHand low');
const shipment = input => call('createShipment', 'ShipmentInput', input, 'id status');
const dispatch = id => call('dispatchShipment', 'ID', id, 'id status');
const deliver = id => call('deliverShipment', 'ID', id, 'id status');

test('шлюз, склад и логистика через публичный контракт', async t => {
  const sku = 'TEST-' + randomUUID().slice(0, 8).toUpperCase();
  const key = {warehouse: 'TEST', sku};
  const config = {...key, name: 'Интеграционный тест', reorderPoint: 5};
  const receipt = {...key, quantity: 20, operationId: randomUUID()};
  const order = {...key, quantity: 12, recipient: 'Тестовый получатель', destination: 'Тестовый город'};
  let first;
  let second;
  const read = async () => {
    const result = await query('{items{sku warehouse onHand low} movements{id sku delta kind}}');
    assert.equal(result.errors, undefined);
    return {stock: result.data.items.find(value => value.sku === sku && value.warehouse === 'TEST'),
      moves: result.data.movements.filter(value => value.sku === sku)};
  };

  await t.test('T1 — готовность шлюза и проверка SDL', async () => {
    assert.equal((await fetch(base + '/health')).status, 200);
    const invalid = await query('{items{missingField}}');
    assert.match(invalid.errors[0].message, /Cannot query field/);
  });
  await t.test('T2 — создание позиции, уникальность и проверка количества', async () => {
    assert.equal((await item(config)).onHand, 0);
    assert.equal((await item(config)).extensions.code, 'DUPLICATE');
    assert.equal((await receive({...receipt, quantity: 0})).extensions.code, 'BAD_INPUT');
    assert.equal((await shipment({...order, sku: 'UNKNOWN-' + sku, operationId: randomUUID()})).extensions.code, 'NOT_FOUND');
  });
  await t.test('T3 — повтор и конфликт ключа приёмки', async () => {
    for (const result of await Promise.all([receive(receipt), receive(receipt)])) assert.equal(result.onHand, 20);
    assert.equal((await receive({...receipt, quantity: 21})).extensions.code, 'KEY_CONFLICT');
    assert.equal((await read()).moves.filter(value => value.kind === 'RECEIPT').length, 1);
  });
  await t.test('T4 — повторное создание черновика и запрет преждевременной доставки', async () => {
    const id = randomUUID();
    const results = await Promise.all([shipment({...order, operationId: id}), shipment({...order, operationId: id})]);
    first = results[0].id;
    assert.equal(first, id);
    assert.deepEqual(results.map(value => value.status), ['DRAFT', 'DRAFT']);
    assert.equal((await shipment({...order, quantity: 13, operationId: id})).extensions.code, 'KEY_CONFLICT');
    second = (await shipment({...order, operationId: randomUUID()})).id;
    assert.notEqual(first, second);
    assert.equal((await deliver(first)).extensions.code, 'BAD_STATUS');
    assert.equal((await read()).stock.onHand, 20);
  });
  await t.test('T5 — конкурирующие отгрузки и повтор без двойного списания', async () => {
    const [a, b] = await Promise.all([dispatch(first), dispatch(second)]);
    const winner = a.status === 'DISPATCHED' ? first : second;
    const loser = winner === first ? second : first;
    assert.equal((winner === first ? b : a).extensions.code, 'INSUFFICIENT_STOCK');
    for (const value of await Promise.all([dispatch(winner), dispatch(winner)])) assert.equal(value.status, 'DISPATCHED');
    let state = await read();
    assert.equal(state.stock.onHand, 8);
    assert.equal(state.moves.filter(value => value.kind === 'ISSUE').length, 1);
    assert.equal((await receive({...receipt, operationId: randomUUID(), quantity: 6})).onHand, 14);
    for (const value of await Promise.all([dispatch(loser), dispatch(loser)])) assert.equal(value.status, 'DISPATCHED');
    state = await read();
    assert.equal(state.stock.onHand, 2);
    assert.equal(state.stock.low, true);
    assert.equal(state.moves.filter(value => value.kind === 'ISSUE').length, 2);
  });
  await t.test('T6 — доставка и повтор после доставки', async () => {
    assert.equal((await deliver(first)).status, 'DELIVERED');
    assert.equal((await deliver(first)).status, 'DELIVERED');
    assert.equal((await dispatch(first)).status, 'DELIVERED');
    assert.equal((await read()).stock.onHand, 2);
  });
});
