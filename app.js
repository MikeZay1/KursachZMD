const byId = id => document.getElementById(id);
const panels = [...document.querySelectorAll('[data-panel]')];
const links = [...document.querySelectorAll('[data-page]')];
const dialog = byId('entry');
const form = byId('entry-form');
const details = byId('details');
const browserDemo = document.querySelector('meta[name="deployment-mode"]')?.content === 'browser-demo';
const shipmentTabs = [...document.querySelectorAll('[data-shipment-filter]')];
const pendingShipments = new Set();
const pageNames = {stock: 'Остатки', shipments: 'Отгрузки', movements: 'Движения'};
const itemFields = 'id warehouse sku name onHand reorderPoint low';
const shipmentFields = 'id warehouse sku quantity recipient destination status createdAt dispatchedAt deliveredAt';
const data = {items: [], movements: [], shipments: []};
const statuses = {DRAFT: 'Черновик', DISPATCHING: 'Ожидает списания', DISPATCHED: 'В пути', DELIVERED: 'Доставлена'};
const integers = new Intl.NumberFormat('ru-RU');
const timestamps = new Intl.DateTimeFormat('ru-RU', {dateStyle: 'short', timeStyle: 'short'});
const dayDate = new Intl.DateTimeFormat('ru-RU', {day: 'numeric', month: 'long'});
const shortDay = new Intl.DateTimeFormat('ru-RU', {day: '2-digit', month: '2-digit'});
const topDate = new Intl.DateTimeFormat('ru-RU', {weekday: 'short', day: 'numeric', month: 'long'});
let activeEntry;
let shipmentFilter = '';
let readVersion = 0;

async function request(action, query, variables = {}) {
  if (browserDemo) {
    const {demoRequest} = await import('./demo.js');
    return demoRequest(action, variables);
  }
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

function button(label, className, action) {
  const node = el('button', label, className);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}

function localDay(value) {
  const date = new Date(value);
  const two = number => String(number).padStart(2, '0');
  return date.getFullYear() + '-' + two(date.getMonth() + 1) + '-' + two(date.getDate());
}

function renderChart() {
  const count = Number(byId('chart-period').value);
  const today = new Date();
  const buckets = Array.from({length: count}, (_, index) => {
    const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() - count + index + 1);
    return {day, date: localDay(day), receipt: 0, issue: 0};
  });
  const byDay = new Map(buckets.map(bucket => [bucket.date, bucket]));
  for (const move of data.movements) {
    const bucket = byDay.get(localDay(move.at));
    if (bucket) bucket[move.kind === 'RECEIPT' ? 'receipt' : 'issue'] += Math.abs(move.delta);
  }
  const ceiling = Math.max(1, ...buckets.map(({receipt, issue}) => Math.max(receipt, issue)));
  const chart = byId('stock-chart');
  const hint = byId('chart-hint');
  const defaultHint = 'Выберите день, чтобы открыть его операции.';
  hint.textContent = defaultHint;
  byId('chart-in').textContent = integers.format(buckets.reduce((sum, day) => sum + day.receipt, 0));
  byId('chart-out').textContent = integers.format(buckets.reduce((sum, day) => sum + day.issue, 0));
  chart.style.setProperty('--days', count);
  chart.replaceChildren(...buckets.map(({day, date, receipt, issue}, index) => {
    const description = dayDate.format(day) + ' · приёмка ' + integers.format(receipt) +
      ' шт. · списание ' + integers.format(issue) + ' шт.';
    const node = button(undefined, 'chart-day', () => {
      byId('movement-kind').value = '';
      byId('movement-search').value = '';
      byId('movement-day').value = date;
      renderMovements();
      location.hash = 'movements';
    });
    node.title = description;
    node.setAttribute('aria-label', description + '. Открыть журнал.');
    const bars = el('span', undefined, 'chart-bars');
    bars.setAttribute('aria-hidden', 'true');
    for (const [amount, style] of [[receipt, 'chart-bar'], [issue, 'chart-bar out']]) {
      const bar = el('i', undefined, style);
      bar.style.height = amount ? Math.max(4, amount / ceiling * 100) + '%' : '0';
      bars.append(bar);
    }
    const showLabel = count === 7 || index % (count === 14 ? 2 : 5) === 0 || index === count - 1;
    node.append(bars, el('small', showLabel ? shortDay.format(day) : ''));
    node.addEventListener('mouseenter', () => { hint.textContent = description; });
    node.addEventListener('focus', () => { hint.textContent = description; });
    node.addEventListener('mouseleave', () => { if (node !== document.activeElement) hint.textContent = defaultHint; });
    node.addEventListener('blur', () => { hint.textContent = defaultHint; });
    return node;
  }));
  chart.scrollLeft = chart.scrollWidth;
}

function displayDetails(title, subtitle, entries, eventTitle, events, actions = []) {
  byId('detail-title').textContent = title;
  const facts = el('dl', undefined, 'detail-grid');
  for (const [label, value] of entries) {
    const pair = el('div');
    pair.append(el('dt', label), el('dd', value));
    facts.append(pair);
  }
  const timeline = el('ol', undefined, 'timeline');
  for (const [label, date] of events) {
    const event = el('li', label);
    if (date) {
      const time = el('small', timestamps.format(new Date(date)));
      event.append(time);
    }
    timeline.append(event);
  }
  const content = byId('detail-content');
  content.replaceChildren(el('p', subtitle, 'detail-subtitle'), facts, el('h3', eventTitle));
  content.append(events.length ? timeline : el('p', 'Записей пока нет.', 'detail-subtitle'));
  if (actions.length) {
    const footer = el('div', undefined, 'dialog-footer');
    footer.append(...actions);
    content.append(footer);
  }
  details.showModal();
}

function showItem(item) {
  const moves = data.movements.filter(move => move.sku === item.sku && move.warehouse === item.warehouse)
    .slice(0, 5).map(move => [movementLabel(move) + ' · ' + signed(move.delta) + ' шт.', move.at]);
  const actions = [
    button('Создать отгрузку', 'secondary', () => { details.close(); openEntry('shipment', item.id); }),
    button('Принять товар', '', () => { details.close(); openEntry('receipt', item.id); })
  ];
  displayDetails(item.name, item.warehouse + ' / ' + item.sku,
    [['В наличии', integers.format(item.onHand) + ' шт.'], ['Минимальный остаток', integers.format(item.reorderPoint) + ' шт.']],
    'Последние движения по товару', moves, actions);
}

function renderOverview() {
  const low = data.items.filter(item => item.low)
    .sort((a, b) => a.onHand / (a.reorderPoint || 1) - b.onHand / (b.reorderPoint || 1) || a.onHand - b.onHand);
  const warehouses = new Set(data.items.map(item => item.warehouse)).size;
  byId('item-total').textContent = integers.format(data.items.length);
  byId('unit-total').textContent = integers.format(data.items.reduce((sum, item) => sum + item.onHand, 0));
  byId('warehouse-total').textContent = 'Складов в учёте: ' + integers.format(warehouses);
  byId('low-total').textContent = integers.format(low.length);
  byId('attention-count').textContent = integers.format(low.length);
  byId('show-low').hidden = low.length === 0;
  const list = byId('replenish-list');
  list.replaceChildren(...low.slice(0, 3).map(item => {
    const node = button(undefined, 'replenish-item', () => showItem(item));
    const label = el('span');
    label.append(el('strong', item.name), el('small', item.warehouse + ' / ' + item.sku));
    node.append(label, el('span', integers.format(item.onHand) + ' / ' + integers.format(item.reorderPoint) + ' шт.', 'replenish-qty'));
    return node;
  }));
  if (!low.length) list.append(el('p', 'Все позиции выше установленного минимума.', 'detail-subtitle'));
  renderChart();
}

function renderStock() {
  const warehouseFilter = byId('warehouse-filter');
  const low = byId('low-filter').checked;
  const query = byId('search').value.trim().toLocaleLowerCase('ru-RU');
  const sort = byId('stock-sort').value;
  const matches = data.items.filter(item => (!warehouseFilter.value || item.warehouse === warehouseFilter.value) &&
    (!low || item.low) && (item.name + ' ' + item.sku).toLocaleLowerCase('ru-RU').includes(query));
  if (sort === 'count') matches.sort((a, b) => a.onHand - b.onHand);
  if (sort === 'name') matches.sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  const body = byId('stock-rows');
  body.replaceChildren(...matches.map(item => row([button(item.name, 'row-link', () => showItem(item)), el('small', item.sku)],
    el('span', item.warehouse, 'warehouse'), el('span', integers.format(item.onHand) + ' шт.', 'number'),
    integers.format(item.reorderPoint), el('span', item.low ? 'Пополнить' : 'В норме', item.low ? 'pill low' : 'pill'))));
  empty(body, 5, data.items.length ? 'По выбранным условиям товары не найдены.' : 'Добавьте первый товар.');
  byId('stock-count').textContent = 'Показано ' + integers.format(matches.length) + ' из ' + integers.format(data.items.length);
  byId('stock-reset').hidden = !(query || warehouseFilter.value || low || sort !== 'default');
  byId('low-metric').setAttribute('aria-pressed', String(low));
}

const signed = amount => (amount > 0 ? '+' : '') + integers.format(amount);
const movementLabel = move => move.kind === 'RECEIPT' ? 'Приёмка' : 'Списание';

function renderMovements() {
  const body = byId('movement-rows');
  const query = byId('movement-search').value.trim().toUpperCase();
  const kind = byId('movement-kind').value;
  const day = byId('movement-day').value;
  const moves = data.movements.filter(move => (!kind || move.kind === kind) &&
    (!day || localDay(move.at) === day) && (move.sku + ' ' + move.warehouse).includes(query));
  body.replaceChildren(...moves.map(move => row(timestamps.format(new Date(move.at)),
    el('span', movementLabel(move), 'pill ' + (move.kind === 'ISSUE' ? 'low' : '')), move.sku,
    el('span', move.warehouse, 'warehouse'), el('span', signed(move.delta), 'number ' + (move.delta > 0 ? 'receipt' : 'issue')))));
  empty(body, 5, 'Движений по выбранным условиям нет.');
  byId('movement-count').textContent = 'Показано ' + integers.format(moves.length) + ' из ' + integers.format(data.movements.length);
  byId('movement-reset').hidden = !(query || kind || day);
}

async function changeShipment(shipment, control) {
  if (pendingShipments.has(shipment.id)) return;
  pendingShipments.add(shipment.id);
  control.disabled = true;
  const action = shipment.status === 'DISPATCHED' ? 'deliverShipment' : 'dispatchShipment';
  try {
    await request(action, 'mutation($id:ID!){' + action + '(id:$id){id status}}', {id: shipment.id});
    showMessage(action === 'deliverShipment' ? 'Доставка подтверждена' : 'Товар списан, отгрузка в пути');
    await load();
  } catch (error) {
    showMessage(error.message, true);
    await load();
  } finally {
    pendingShipments.delete(shipment.id);
    renderShipments();
  }
}

function showShipment(shipment) {
  const events = [['Черновик создан', shipment.createdAt]];
  if (shipment.status === 'DISPATCHING') events.push(['Ожидает списания']);
  if (shipment.dispatchedAt) events.push(['Отправлена со склада', shipment.dispatchedAt]);
  if (shipment.deliveredAt) events.push(['Доставка подтверждена', shipment.deliveredAt]);
  displayDetails(shipment.recipient, shipment.destination, [
    ['Статус', statuses[shipment.status]], ['Склад / артикул', shipment.warehouse + ' / ' + shipment.sku],
    ['Количество', integers.format(shipment.quantity) + ' шт.'], ['Создана', timestamps.format(new Date(shipment.createdAt))]
  ], 'История отгрузки', events);
}

function renderShipments() {
  const body = byId('shipment-rows');
  const query = byId('shipment-search').value.trim().toLocaleLowerCase('ru-RU');
  const matches = data.shipments.filter(item => (!shipmentFilter || item.status === shipmentFilter) &&
    [item.recipient, item.destination, item.sku, item.warehouse].join(' ').toLocaleLowerCase('ru-RU').includes(query));
  const names = {DRAFT: 'Отправить', DISPATCHING: 'Повторить отправку', DISPATCHED: 'Подтвердить доставку'};
  body.replaceChildren(...matches.map(item => {
    let action = '—';
    if (names[item.status]) {
      action = button(names[item.status], 'small secondary', () => changeShipment(item, action));
      action.disabled = pendingShipments.has(item.id);
    }
    return row([button(item.recipient, 'row-link', () => showShipment(item)), el('small', item.destination)],
      [el('strong', item.sku), el('span', item.warehouse, 'warehouse')],
      el('span', integers.format(item.quantity) + ' шт.', 'number'), timestamps.format(new Date(item.createdAt)),
      el('span', statuses[item.status], 'pill ' + item.status), action);
  }));
  empty(body, 6, data.shipments.length ? 'Отгрузок по выбранным условиям нет.' : 'Создайте первую отгрузку.');
  for (const tab of shipmentTabs) {
    const state = tab.dataset.shipmentFilter;
    tab.setAttribute('aria-pressed', String(state === shipmentFilter));
    tab.querySelector('span').textContent = integers.format(data.shipments.filter(item => !state || item.status === state).length);
  }
  const active = data.shipments.filter(item => item.status !== 'DELIVERED').length;
  byId('shipment-nav-count').textContent = integers.format(active);
  byId('shipment-nav-count').hidden = active === 0;
  byId('shipment-count').textContent = 'Показано ' + integers.format(matches.length) + ' из ' + integers.format(data.shipments.length);
}

async function load() {
  const version = ++readVersion;
  byId('refresh').disabled = true;
  try {
    const result = await request('dashboard', 'query Dashboard {items{' + itemFields +
      '} shipments{' + shipmentFields + '} movements{id warehouse sku kind delta at}}');
    if (version !== readVersion) return;
    Object.assign(data, result);
    const warehouseFilter = byId('warehouse-filter');
    const selected = warehouseFilter.value;
    const codes = [...new Set(data.items.map(item => item.warehouse))];
    warehouseFilter.replaceChildren(new Option('Все склады', ''), ...codes.map(code => new Option(code, code)));
    warehouseFilter.value = codes.includes(selected) ? selected : '';
    renderOverview();
    renderStock();
    renderShipments();
    renderMovements();
    byId('connection').textContent = browserDemo ? 'Данные в браузере' : 'Сервисы доступны';
    byId('connection').parentElement.dataset.online = 'true';
  } catch (error) {
    if (version !== readVersion) return;
    showMessage(error.message, true);
    byId('connection').textContent = browserDemo ? 'Данные демо недоступны' : 'Нет связи с сервисами';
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

function openEntry(kind, itemId) {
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
  const selector = form.elements.namedItem('item');
  const hint = byId('entry-hint');
  hint.hidden = true;
  if (selector) {
    if (itemId) selector.value = itemId;
    const updateSelection = () => {
      const selected = data.items.find(item => item.id === selector.value);
      hint.hidden = !selected;
      if (selected) hint.textContent = 'Сейчас на складе: ' + integers.format(selected.onHand) + ' шт.' +
        (kind === 'shipment' ? ' Остаток изменится при отправке.' : '');
    };
    selector.addEventListener('change', updateSelection);
    updateSelection();
  }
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
    await request(action, 'mutation($input:' + type + '!){' + action + '(input:$input){id}}', {input: payload});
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
for (const id of ['search', 'warehouse-filter', 'low-filter', 'stock-sort']) byId(id).addEventListener('input', renderStock);
for (const id of ['movement-search', 'movement-kind', 'movement-day']) byId(id).addEventListener('input', renderMovements);
byId('shipment-search').addEventListener('input', renderShipments);
for (const tab of shipmentTabs) tab.addEventListener('click', () => {
  shipmentFilter = tab.dataset.shipmentFilter;
  renderShipments();
});
byId('stock-reset').addEventListener('click', () => {
  byId('search').value = '';
  byId('warehouse-filter').value = '';
  byId('stock-sort').value = 'default';
  byId('low-filter').checked = false;
  renderStock();
  byId('search').focus();
});
byId('movement-reset').addEventListener('click', () => {
  for (const id of ['movement-search', 'movement-kind', 'movement-day']) byId(id).value = '';
  renderMovements();
  byId('movement-search').focus();
});
function showLowStock() {
  byId('search').value = '';
  byId('warehouse-filter').value = '';
  byId('low-filter').checked = true;
  renderStock();
  byId('stock-heading').focus();
}
byId('show-low').addEventListener('click', showLowStock);
byId('low-metric').addEventListener('click', () => {
  if (byId('low-filter').checked) {
    byId('low-filter').checked = false;
    renderStock();
  } else {
    showLowStock();
  }
});
byId('chart-period').addEventListener('change', renderChart);
byId('details-close').addEventListener('click', () => details.close());
byId('refresh').addEventListener('click', () => { showMessage(''); load(); });

function navigate() {
  const hash = location.hash.slice(1);
  if (hash === 'workspace') return;
  const current = Object.hasOwn(pageNames, hash) ? hash : 'stock';
  byId('current-page').textContent = pageNames[current];
  for (const panel of panels) panel.hidden = panel.id !== current;
  for (const link of links) {
    if (link.dataset.page === current) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
}
const today = new Date();
byId('today').textContent = topDate.format(today);
byId('today').dateTime = localDay(today);
window.addEventListener('hashchange', navigate);
byId('demo-notice').hidden = !browserDemo;
navigate();
load();
