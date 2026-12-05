const byId = id => document.getElementById(id);
const panels = [...document.querySelectorAll('[data-panel]')];
const links = [...document.querySelectorAll('[data-page]')];
const dialog = byId('entry');
const form = byId('entry-form');
const itemFields = 'id warehouse sku name onHand reorderPoint low';
const shipmentFields = 'id warehouse sku quantity recipient destination status createdAt dispatchedAt deliveredAt';
const data = {items: [], movements: [], shipments: []};
const statuses = {DRAFT: 'Черновик', DISPATCHING: 'Ожидает списания', DISPATCHED: 'В пути', DELIVERED: 'Доставлена'};
const integers = new Intl.NumberFormat('ru-RU');
const timestamps = new Intl.DateTimeFormat('ru-RU', {dateStyle: 'short', timeStyle: 'short'});
let activeEntry;
let readVersion = 0;

async function graphql(query, variables = {}) {
  const response = await fetch('/graphql', {
    method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({query, variables})
  }).catch(() => { throw new Error('Нет соединения с сервером'); });
  const result = await response.json().catch(() => { throw new Error('Сервер вернул неизвестный ответ'); });
  if (result.errors?.length) throw new Error(result.errors[0].message);
  if (!response.ok || !result.data) throw new Error('Запрос не выполнен');
  return result.data;
}

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function row(...values) {
  const tr = el('tr');
  for (const value of values) {
    const td = el('td');
    for (const part of [value].flat()) td.append(part);
    tr.append(td);
  }
  return tr;
}

function empty(body, columns, label) {
  if (body.children.length) return;
  const tr = row(label);
  tr.firstChild.colSpan = columns;
  tr.firstChild.className = 'empty';
  body.append(tr);
}

function showMessage(message, error = false) {
  const notice = byId('notice');
  notice.className = error ? 'error' : '';
  notice.textContent = message;
  notice.hidden = message.length === 0;
}

function renderStock() {
  const warehouseFilter = byId('warehouse-filter');
  const selected = warehouseFilter.value;
  const codes = [...new Set(data.items.map(item => item.warehouse))];
  warehouseFilter.replaceChildren(new Option('Все склады', ''), ...codes.map(code => new Option(code, code)));
  warehouseFilter.value = codes.includes(selected) ? selected : '';

  byId('item-total').textContent = integers.format(data.items.length);
  byId('unit-total').textContent = integers.format(data.items.reduce((sum, item) => sum + item.onHand, 0));
  byId('low-total').textContent = integers.format(data.items.filter(item => item.low).length);
  const query = byId('search').value.trim().toLowerCase();
  const matches = data.items.filter(item => (!warehouseFilter.value || item.warehouse === warehouseFilter.value) &&
    (!byId('low-filter').checked || item.low) && (item.name + ' ' + item.sku).toLowerCase().includes(query));
  const body = byId('stock-rows');
  body.replaceChildren(...matches.map(item => row([el('strong', item.name), el('small', item.sku)], item.warehouse,
    integers.format(item.onHand), integers.format(item.reorderPoint),
    el('span', item.low ? 'Пополнить' : 'В норме', item.low ? 'pill low' : 'pill'))));
  empty(body, 5, 'Товары не найдены');
}

function renderMovements() {
  const body = byId('movement-rows');
  body.replaceChildren(...data.movements.map(item => row(timestamps.format(new Date(item.at)),
    item.kind === 'RECEIPT' ? 'Приёмка' : 'Списание', item.sku, item.warehouse,
    (item.delta > 0 ? '+' : '') + integers.format(item.delta))));
  empty(body, 5, 'Движений пока нет');
}

async function changeShipment(shipment, button) {
  button.disabled = true;
  const action = shipment.status === 'DISPATCHED' ? 'deliverShipment' : 'dispatchShipment';
  try {
    await graphql('mutation($id:ID!){' + action + '(id:$id){id status}}', {id: shipment.id});
    showMessage(action === 'deliverShipment' ? 'Доставка подтверждена' : 'Товар списан, отгрузка в пути');
    await load();
  } catch (error) {
    showMessage(error.message, true);
    await load();
  } finally {
    button.disabled = false;
  }
}

function renderShipments() {
  const body = byId('shipment-rows');
  body.replaceChildren(...data.shipments.map(item => {
    const names = {DRAFT: 'Отправить', DISPATCHING: 'Повторить отправку', DISPATCHED: 'Подтвердить доставку'};
    let action = '—';
    if (names[item.status]) {
      action = el('button', names[item.status], 'small secondary');
      action.type = 'button';
      action.addEventListener('click', () => changeShipment(item, action));
    }
    return row([el('strong', item.recipient), el('small', item.destination)], item.sku + ' / ' + item.warehouse,
      integers.format(item.quantity), timestamps.format(new Date(item.createdAt)),
      el('span', statuses[item.status], 'pill ' + item.status), action);
  }));
  empty(body, 6, 'Отгрузок пока нет');
}

async function load() {
  const version = ++readVersion;
  byId('refresh').disabled = true;
  try {
    const result = await graphql('query Dashboard {items{' + itemFields +
      '} shipments{' + shipmentFields + '} movements{id warehouse sku kind delta at}}');
    if (version !== readVersion) return;
    Object.assign(data, result);
    renderStock();
    renderShipments();
    renderMovements();
    byId('connection').textContent = 'Сервисы доступны';
    byId('connection').parentElement.dataset.online = 'true';
  } catch (error) {
    if (version !== readVersion) return;
    showMessage(error.message, true);
    byId('connection').textContent = 'Нет связи с сервисами';
    byId('connection').parentElement.dataset.online = 'false';
  } finally {
    if (version === readVersion) byId('refresh').disabled = false;
  }
}

function input(name, label, options = {}) {
  const node = el('label', label);
  const field = el('input');
  field.name = name;
  field.required = true;
  Object.assign(field, options);
  node.append(field);
  return node;
}

function itemSelect() {
  const label = el('label', 'Склад и товар');
  const select = el('select');
  select.name = 'item';
  select.required = true;
  select.append(new Option('Выберите товар', ''), ...data.items.map(item =>
    new Option(item.warehouse + ' / ' + item.sku + ' — ' + item.name, item.id)));
  label.append(select);
  return label;
}

function openEntry(kind) {
  const titles = {item: 'Добавить товар', receipt: 'Принять товар', shipment: 'Создать отгрузку'};
  if (kind !== 'item' && data.items.length === 0) {
    showMessage('Сначала добавьте товар на склад', true);
    return;
  }
  activeEntry = {kind, operationId: crypto.randomUUID(), fingerprint: null};
  byId('entry-title').textContent = titles[kind];
  byId('form-error').hidden = true;
  const amount = input('quantity', 'Количество, шт.', {type: 'number', min: 1, max: 1000000, step: 1});
  const fields = kind === 'item' ? [
    input('warehouse', 'Код склада', {maxLength: 32, placeholder: 'MSK'}),
    input('sku', 'Артикул', {maxLength: 32, placeholder: 'BOX-40'}),
    input('name', 'Название', {maxLength: 100}),
    input('reorderPoint', 'Минимальный остаток, шт.', {type: 'number', min: 0, max: 1000000, step: 1, value: 0})
  ] : [itemSelect(), amount];
  if (kind === 'shipment') fields.push(input('recipient', 'Получатель', {maxLength: 100}),
    input('destination', 'Пункт назначения', {maxLength: 160}));
  byId('fields').replaceChildren(...fields);
  dialog.showModal();
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  const {kind} = activeEntry;
  const fields = Object.fromEntries(new FormData(form));
  let payload;
  if (kind === 'item') {
    payload = {...fields, reorderPoint: Number(fields.reorderPoint)};
  } else {
    const [warehouse, sku] = fields.item.split('/');
    const {item, ...rest} = fields;
    payload = {...rest, warehouse, sku, quantity: Number(fields.quantity)};
    const fingerprint = JSON.stringify(payload);
    if (activeEntry.fingerprint && activeEntry.fingerprint !== fingerprint) activeEntry.operationId = crypto.randomUUID();
    activeEntry.fingerprint = fingerprint;
    payload.operationId = activeEntry.operationId;
  }
  const ops = {item: ['ItemInput', 'createItem', 'Товар добавлен'],
    receipt: ['ReceiptInput', 'receiveStock', 'Приёмка проведена'],
    shipment: ['ShipmentInput', 'createShipment', 'Черновик отгрузки создан']};
  const [type, action, success] = ops[kind];
  const submit = byId('submit');
  submit.disabled = true;
  byId('form-error').hidden = true;
  try {
    await graphql('mutation($input:' + type + '!){' + action + '(input:$input){id}}', {input: payload});
    dialog.close();
    showMessage(success);
    await load();
  } catch (error) {
    byId('form-error').textContent = error.message;
    byId('form-error').hidden = false;
  } finally {
    submit.disabled = false;
  }
});

function closeEntry() {
  if (!byId('submit').disabled) dialog.close();
}
dialog.addEventListener('cancel', event => { if (byId('submit').disabled) event.preventDefault(); });
byId('close').addEventListener('click', closeEntry);
byId('cancel').addEventListener('click', closeEntry);
document.querySelectorAll('[data-dialog]').forEach(button => button.addEventListener('click', () => openEntry(button.dataset.dialog)));
for (const id of ['search', 'warehouse-filter', 'low-filter']) byId(id).addEventListener('input', renderStock);
byId('refresh').addEventListener('click', () => { showMessage(''); load(); });

function navigate() {
  const hash = location.hash.slice(1);
  const current = panels.some(panel => panel.id === hash) ? hash : 'stock';
  for (const panel of panels) panel.hidden = panel.id !== current;
  for (const link of links) {
    if (link.dataset.page === current) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
}
window.addEventListener('hashchange', navigate);
navigate();
load();
