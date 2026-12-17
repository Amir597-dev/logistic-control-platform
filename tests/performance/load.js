// Logistics Control System – baseline load test (spec section 11, ADR 0011).
//
// 50 virtual users (LOAD_VUS) run a read / write / report mix against the API for
// LOAD_DURATION (default 3m) after a 30 s ramp-up. The thresholds are the
// engineering acceptance targets of the specification:
//   - 95 % of ordinary reads under 500 ms and writes under 800 ms;
//   - common filtered reports under 5 s;
//   - unexpected server errors below 1 % (no 5xx; every check passes).
// File transfer is excluded, as the specification says: the writes are JSON
// (orders) and small multipart postings without attachments (deposits).
//
// Run with tests/performance/run.mjs, which reads the seeded accounts, or
// directly: k6 run -e K6_API_URL=... -e K6_ORIGIN=... -e K6_USERNAME=... -e K6_PASSWORD=... load.js
import { check, fail, group } from 'k6';
import http from 'k6/http';
import { Counter } from 'k6/metrics';

const API = __ENV.K6_API_URL || 'http://127.0.0.1:4100/api/v1';
const ORIGIN = __ENV.K6_ORIGIN || 'http://localhost:3100';
const VUS = Number(__ENV.LOAD_VUS || 50);
const DURATION = __ENV.LOAD_DURATION || '3m';
const SEED_ORDERS = Number(__ENV.LOAD_SEED_ORDERS || 200);
// setup() creates the seed orders one by one: on a remote staging server that
// takes far longer than k6's 60 s default.
const SETUP_TIMEOUT = __ENV.LOAD_SETUP_TIMEOUT || '15m';

const serverErrors = new Counter('server_errors');

export const options = {
  // Each virtual user signs in once and keeps its session cookie across
  // iterations (k6 clears the jar after every iteration by default).
  noCookiesReset: true,
  scenarios: {
    mixed: {
      executor: 'ramping-vus',
      startVUs: 1,
      stages: [
        { duration: '30s', target: VUS },
        { duration: DURATION, target: VUS },
        { duration: '10s', target: 0 },
      ],
      gracefulRampDown: '10s',
    },
  },
  thresholds: {
    'http_req_duration{type:read}': ['p(95)<500'],
    'http_req_duration{type:write}': ['p(95)<800'],
    'http_req_duration{type:report}': ['p(95)<5000'],
    http_req_failed: ['rate<0.01'],
    checks: ['rate>0.99'],
    server_errors: ['count<1'],
  },
  setupTimeout: SETUP_TIMEOUT,
  summaryTrendStats: ['avg', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

function headers(csrf, extra) {
  return Object.assign(
    { Origin: ORIGIN, 'Content-Type': 'application/json' },
    csrf ? { 'X-CSRF-Token': csrf } : {},
    extra || {},
  );
}

function signIn() {
  const response = http.post(
    `${API}/auth/login`,
    JSON.stringify({ username: __ENV.K6_USERNAME, password: __ENV.K6_PASSWORD }),
    { headers: headers(), tags: { type: 'login' } },
  );
  if (response.status !== 200) fail(`sign-in failed: ${response.status} ${response.body}`);
  return response.json('data.csrfToken');
}

let failuresLogged = 0;

function record(response, type) {
  if (response.status >= 500) serverErrors.add(1, { type });
  // K6_DEBUG=1 prints the first failures of each virtual user.
  if (__ENV.K6_DEBUG && response.status >= 400 && failuresLogged < 3) {
    failuresLogged += 1;
    console.warn(
      `${response.request.method} ${response.url} → ${response.status} ${String(response.body).slice(0, 160)}`,
    );
  }
  return response;
}

function get(path, type, name) {
  return record(
    http.get(`${API}${path}`, { headers: headers(), tags: { type, name: name || path } }),
    type,
  );
}

const BOUNDARY = 'k6-lcs-boundary';

/** A multipart body with one JSON text field and no file (k6 sends plain objects URL-encoded). */
function multipart(field, value) {
  return [
    `--${BOUNDARY}`,
    `Content-Disposition: form-data; name="${field}"`,
    '',
    JSON.stringify(value),
    `--${BOUNDARY}--`,
    '',
  ].join('\r\n');
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

/** Creates the reference records and enough orders for list and report queries to be representative. */
export function setup() {
  const csrf = signIn();
  const post = (path, body) => {
    const response = http.post(`${API}${path}`, JSON.stringify(body), { headers: headers(csrf) });
    if (response.status !== 201) fail(`${path}: ${response.status} ${response.body}`);
    return response.json('data');
  };
  const suffix = Date.now().toString(36).toUpperCase();
  const customer = post('/customers', {
    customerName: 'Load Test',
    companyName: `Load Test Trading ${suffix}`,
    // Five letters from the run's time stamp, so repeated runs do not collide.
    initials: `K${suffix
      .slice(-4)
      .split('')
      .map((character) => String.fromCharCode(65 + (parseInt(character, 36) % 26)))
      .join('')}`,
    registrationDate: '2020-01-01',
  });
  const agent = post('/agents', { name: `Load Test Agent ${suffix}` });
  const orders = [];
  const started = Date.now();
  for (let index = 0; index < SEED_ORDERS; index += 1) {
    orders.push(
      post('/orders', {
        orderNumber: `BL-K6-${suffix}-${index}`,
        orderDate: today(),
        customerId: customer.id,
        agentId: agent.id,
        goodsDescription: 'Bulk wheat',
        shipmentType: 'BULK',
        bulk: { quantity: '100', quantityUnit: 'MT', weightTons: '100' },
      }).id,
    );
    if ((index + 1) % 10 === 0 || index + 1 === SEED_ORDERS) {
      console.log(
        `setup: ${index + 1}/${SEED_ORDERS} seed orders (${Math.round((Date.now() - started) / 1000)} s)`,
      );
    }
  }
  return { customerId: customer.id, agentId: agent.id, orders, suffix };
}

let csrfToken;

export default function (data) {
  if (!csrfToken) csrfToken = signIn();
  const roll = Math.random();
  const orderId = data.orders[Math.floor(Math.random() * data.orders.length)];

  if (roll < 0.7) {
    group('reads', () => {
      const responses = [
        get(`/orders?page=${1 + Math.floor(Math.random() * 5)}&pageSize=25`, 'read', 'GET /orders'),
        get(`/orders/${orderId}`, 'read', 'GET /orders/:id'),
        get(`/orders?search=K6&status=PENDING&pageSize=25`, 'read', 'GET /orders?search'),
        get('/operations?pageSize=25', 'read', 'GET /operations'),
        get('/waybills?pageSize=25', 'read', 'GET /waybills'),
        get('/customers?pageSize=25', 'read', 'GET /customers'),
        get(
          `/finance/ledger?customerId=${data.customerId}&pageSize=25`,
          'read',
          'GET /finance/ledger',
        ),
        get(`/finance/accounts/CUSTOMER/${data.customerId}`, 'read', 'GET /finance/accounts/:id'),
      ];
      for (const response of responses) check(response, { 'read 200': (r) => r.status === 200 });
    });
  } else if (roll < 0.9) {
    group('writes', () => {
      const order = record(
        http.post(
          `${API}/orders`,
          JSON.stringify({
            orderNumber: `BL-K6W-${data.suffix}-${__VU}-${__ITER}`,
            orderDate: today(),
            customerId: data.customerId,
            agentId: data.agentId,
            goodsDescription: 'Bulk cement',
            shipmentType: 'BULK',
            bulk: { quantity: '20', quantityUnit: 'MT', weightTons: '20' },
          }),
          { headers: headers(csrfToken), tags: { type: 'write', name: 'POST /orders' } },
        ),
        'write',
      );
      check(order, { 'order 201': (r) => r.status === 201 });
      const deposit = record(
        http.post(
          `${API}/finance/deposits`,
          multipart('deposit', {
            accountType: 'CUSTOMER',
            accountId: data.customerId,
            transactionDate: today(),
            paymentMethod: 'CASH',
            currency: 'USD',
            amount: '10',
            remarks: `Load ${__VU}-${__ITER}`,
          }),
          {
            headers: {
              Origin: ORIGIN,
              'X-CSRF-Token': csrfToken,
              'Content-Type': `multipart/form-data; boundary=${BOUNDARY}`,
            },
            tags: { type: 'write', name: 'POST /finance/deposits' },
          },
        ),
        'write',
      );
      check(deposit, { 'deposit 201': (r) => r.status === 201 });
    });
  } else {
    group('reports', () => {
      const responses = [
        get(
          `/reports/order-dashboard?customerId=${data.customerId}`,
          'report',
          'GET /reports/order-dashboard',
        ),
        get(
          `/reports/customer-transactions?customerId=${data.customerId}&from=2020-01-01`,
          'report',
          'GET /reports/customer-transactions',
        ),
        get(
          '/reports/expenses-by-order?from=2020-01-01',
          'report',
          'GET /reports/expenses-by-order',
        ),
        get('/dashboards/operations', 'report', 'GET /dashboards/operations'),
      ];
      for (const response of responses) check(response, { 'report 200': (r) => r.status === 200 });
    });
  }
}
