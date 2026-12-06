const storageKey = 'sklad-potok-browser-demo-v1';
const operationIdPattern = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const now = () => new Date().toISOString();

function seed() {
  const at = now();
  const items = [
    ['MSK', 'BOX-40', 'Коробка 40 × 30 см', 128, 30],
    ['MSK', 'TAPE-50', 'Упаковочная лента', 18, 20],
    ['MSK', 'FILM-20', 'Стрейч-плёнка', 64, 15],
    ['SPB', 'BOX-40', 'Коробка 40 × 30 см', 42, 12],
    ['SPB', 'LABEL-01', 'Термоэтикетки', 7, 10]
  ].map(([warehouse, sku, name, onHand, reorderPoint]) =>
    ({id: warehouse + '/' + sku, warehouse, sku, name, onHand, reorderPoint}));
  return {
    items,
    movements: items.map(({warehouse, sku, onHand}) =>
      ({id: crypto.randomUUID(), warehouse, sku, kind: 'RECEIPT', delta: onHand, at})),
    shipments: [{id: crypto.randomUUID(), warehouse: 'MSK', sku: 'BOX-40', quantity: 24,
      recipient: 'Магазин «Линия»', destination: 'Москва', status: 'DRAFT', createdAt: at,
      dispatchedAt: null, deliveredAt: null}]
  };
}

function save(state) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(state));
  } catch {
    throw new Error('Не удалось сохранить данные демо. Проверьте доступ к локальному хранилищу браузера.');
  }
}

function read() {
  const saved = localStorage.getItem(storageKey);
  if (saved) return JSON.parse(saved);
  const state = seed();
  save(state);
  return state;
}

function code(value, label) {
  const normalized = value.trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9_-]{0,31}$/.test(normalized)) {
    throw new Error(label + ' допускает до 32 латинских букв, цифр, дефисов и знаков подчёркивания.');
  }
  return normalized;
}

function itemKey(input) {
  const warehouse = code(input.warehouse, 'Код склада');
  const sku = code(input.sku, 'Артикул');
  return {id: warehouse + '/' + sku, warehouse, sku};
}

function requiredText(value, label) {
  const trimmed = value.trim();
  if (!trimmed) throw new Error('Заполните поле «' + label + '».');
  return trimmed;
}

function units(value, min = 1) {
  if (!Number.isInteger(value) || value < min || value > 1000000) {
    throw new Error('Количество должно быть целым числом от ' + min + ' до 1 000 000.');
  }
  return value;
}

function operationId(value) {
  if (!operationIdPattern.test(value)) throw new Error('Некорректный идентификатор операции.');
  return value.toLowerCase();
}

function findItem(state, id) {
  const item = state.items.find(candidate => candidate.id === id);
  if (!item) throw new Error('Товар на этом складе не найден.');
  return item;
}

function createItem(state, input) {
  const key = itemKey(input);
  if (state.items.some(item => item.id === key.id)) throw new Error('Такой артикул уже есть на складе.');
  const item = {...key, name: requiredText(input.name, 'Название'), onHand: 0,
    reorderPoint: units(input.reorderPoint, 0)};
  state.items.push(item);
  return item;
}

function moveStock(state, item, id, kind, delta) {
  const movements = state.movements.filter(move => move.sku === item.sku && move.warehouse === item.warehouse);
  const previous = movements.find(move => move.id === id);
  if (previous?.delta === delta && previous.kind === kind) return item;
  if (previous) throw new Error('Идентификатор уже использован для другого движения.');
  if (movements.length >= 5000) throw new Error('Достигнут предел журнала позиции.');
  if (item.onHand + delta < 0) throw new Error('Недостаточно товара для отгрузки.');
  if (item.onHand + delta > 1000000) throw new Error('Достигнут предел остатка.');
  item.onHand += delta;
  state.movements.unshift({id, warehouse: item.warehouse, sku: item.sku, kind, delta, at: now()});
  return item;
}

function createShipment(state, input) {
  const id = operationId(input.operationId);
  const key = itemKey(input);
  findItem(state, key.id);
  const fields = {warehouse: key.warehouse, sku: key.sku, quantity: units(input.quantity),
    recipient: requiredText(input.recipient, 'Получатель'), destination: requiredText(input.destination, 'Пункт назначения')};
  const previous = state.shipments.find(shipment => shipment.id === id);
  if (previous) {
    if (Object.entries(fields).some(([field, value]) => previous[field] !== value)) {
      throw new Error('Идентификатор уже использован для другой отгрузки.');
    }
    return previous;
  }
  const shipment = {id, ...fields, status: 'DRAFT', createdAt: now(), dispatchedAt: null, deliveredAt: null};
  state.shipments.unshift(shipment);
  return shipment;
}

function updateShipment(state, id, action) {
  const shipment = state.shipments.find(candidate => candidate.id === id);
  if (!shipment) throw new Error('Отгрузка не найдена.');
  if (shipment.status === 'DELIVERED') return shipment;
  if (action === 'deliverShipment') {
    if (shipment.status !== 'DISPATCHED') throw new Error('Сначала отправьте отгрузку.');
    shipment.status = 'DELIVERED';
    shipment.deliveredAt = now();
    return shipment;
  }
  if (shipment.status === 'DISPATCHED') return shipment;

  const item = findItem(state, shipment.warehouse + '/' + shipment.sku);
  shipment.status = 'DISPATCHING';
  try {
    moveStock(state, item, id, 'ISSUE', -shipment.quantity);
  } catch (error) {
    save(state);
    throw error;
  }
  shipment.status = 'DISPATCHED';
  shipment.dispatchedAt = now();
  return shipment;
}

function run(action, {input, id}) {
  const state = read();
  if (action === 'dashboard') return {
    items: state.items.toSorted((a, b) => a.id.localeCompare(b.id)).slice(0, 1000)
      .map(item => ({...item, low: item.onHand <= item.reorderPoint})),
    movements: state.movements.slice(0, 100),
    shipments: state.shipments.slice(0, 200)
  };
  let result;
  switch (action) {
    case 'createItem':
      result = createItem(state, input);
      break;
    case 'receiveStock':
      result = moveStock(state, findItem(state, itemKey(input).id), operationId(input.operationId),
        'RECEIPT', units(input.quantity));
      break;
    case 'createShipment':
      result = createShipment(state, input);
      break;
    case 'dispatchShipment':
    case 'deliverShipment':
      result = updateShipment(state, operationId(id), action);
      break;
    default:
      throw new Error('Операция недоступна в демо.');
  }
  save(state);
  return {[action]: result};
}

export async function demoRequest(action, variables) {
  // Serialize read-modify-write across tabs where the Web Locks API is available.
  if (navigator.locks) return navigator.locks.request(storageKey, () => run(action, variables));
  return run(action, variables);
}
