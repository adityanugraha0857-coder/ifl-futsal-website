'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const http = require('node:http');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..');

async function unusedPort() {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

test('Midtrans QRIS payments credit voucher points once after a valid settlement', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ifl-voting-midtrans-test-'));
  const serverKey = 'test-only-midtrans-server-key';
  const qrImage = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  let latestCharge;
  let qrAuthorization;
  const providerServer = http.createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/v2/charge') {
      const chunks = [];
      req.on('data', chunk => chunks.push(chunk));
      req.on('end', () => {
        latestCharge = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        res.writeHead(201, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          status_code: '201',
          order_id: latestCharge.transaction_details.order_id,
          transaction_id: 'midtrans-test-transaction',
          gross_amount: `${latestCharge.transaction_details.gross_amount}.00`,
          payment_type: 'qris',
          transaction_status: 'pending',
          actions: [{
            name: 'generate-qr-code',
            method: 'GET',
            url: `${providerUrl}/v2/qris/midtrans-test-transaction/qr-code`
          }]
        }));
      });
      return;
    }
    if (req.method === 'GET' && req.url === '/v2/qris/midtrans-test-transaction/qr-code') {
      qrAuthorization = req.headers.authorization;
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(qrImage);
      return;
    }
    res.writeHead(404);
    res.end();
  });
  providerServer.listen(0, '127.0.0.1');
  await once(providerServer, 'listening');
  const providerUrl = `http://127.0.0.1:${providerServer.address().port}`;
  const port = await unusedPort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: dataDir,
      NODE_ENV: 'test',
      SESSION_SECRET: 'test-only-session-secret-with-more-than-32-characters',
      MIDTRANS_ENV: 'sandbox',
      MIDTRANS_SERVER_KEY: serverKey,
      MIDTRANS_API_BASE_URL: providerUrl
    },
    stdio: 'inherit'
  });

  async function waitUntilReady() {
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      if (child.exitCode !== null && child.exitCode !== undefined) throw new Error('Test server exited unexpectedly.');
      try {
        const response = await fetch(`${baseUrl}/api/voting/catalog`);
        if (response.ok) return response.json();
      } catch {}
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error('Test server did not start in time.');
  }

  async function request(url, options = {}, cookie = '') {
    const response = await fetch(`${baseUrl}${url}`, {
      ...options,
      headers: {
        ...(options.body && !Buffer.isBuffer(options.body) ? { 'Content-Type': 'application/json' } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
        ...(options.method && options.method !== 'GET' ? { Origin: baseUrl } : {}),
        ...(options.headers || {})
      }
    });
    let payload = {};
    try { payload = await response.json(); } catch {}
    return {
      response,
      payload,
      cookie: response.headers.get('set-cookie')?.split(';', 1)[0] || cookie
    };
  }

  async function notify(notification) {
    return request('/midtrans/notification', {
      method: 'POST',
      body: JSON.stringify(notification)
    });
  }

  try {
    const catalog = await waitUntilReady();
    assert.equal(catalog.payment_mode, 'automatic');

    const registration = await request('/api/voting/register', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Supporter IFL',
        email: 'midtrans@example.test',
        whatsapp: '081234567890',
        password: 'supporter-password-123'
      })
    });
    assert.equal(registration.response.status, 201);

    const payment = await request('/api/voting/payments', {
      method: 'POST',
      body: JSON.stringify({ amount: 10000 })
    }, registration.cookie);
    assert.equal(payment.response.status, 201);
    assert.equal(payment.payload.payment_mode, 'automatic');
    assert.equal(payment.payload.points, 10);
    assert.equal(latestCharge.payment_type, 'qris');
    assert.equal(latestCharge.transaction_details.gross_amount, 10000);
    assert.match(latestCharge.transaction_details.order_id, /^ifl-vote-/);
    assert.equal(latestCharge.customer_details.email, 'midtrans@example.test');

    const qr = await fetch(`${baseUrl}${payment.payload.qr_url}`, {
      headers: { Cookie: registration.cookie }
    });
    assert.equal(qr.status, 200);
    assert.equal(qr.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await qr.arrayBuffer()), qrImage);
    assert.equal(qrAuthorization, `Basic ${Buffer.from(`${serverKey}:`).toString('base64')}`);

    const orderId = latestCharge.transaction_details.order_id;
    const notification = {
      order_id: orderId,
      status_code: '200',
      gross_amount: '10000.00',
      transaction_id: 'midtrans-test-transaction',
      transaction_status: 'settlement',
      payment_type: 'qris',
      currency: 'IDR',
      fraud_status: 'accept'
    };
    notification.signature_key = createHash('sha512')
      .update(`${notification.order_id}${notification.status_code}${notification.gross_amount}${serverKey}`)
      .digest('hex');
    const invalidSignature = await notify({ ...notification, signature_key: '0'.repeat(128) });
    assert.equal(invalidSignature.response.status, 401);
    const invalidAmount = { ...notification, gross_amount: '9000.00' };
    invalidAmount.signature_key = createHash('sha512')
      .update(`${invalidAmount.order_id}${invalidAmount.status_code}${invalidAmount.gross_amount}${serverKey}`)
      .digest('hex');
    const amountMismatch = await notify(invalidAmount);
    assert.equal(amountMismatch.response.status, 400);

    const settlement = await notify(notification);
    assert.equal(settlement.response.status, 200);
    assert.equal(settlement.payload.status, 'approved');
    const duplicateSettlement = await notify(notification);
    assert.equal(duplicateSettlement.response.status, 200);

    const status = await request(`/api/voting/payments/${payment.payload.payment_id}/status`, {}, registration.cookie);
    assert.equal(status.payload.status, 'approved');
    const account = await request('/api/voting/account', {}, registration.cookie);
    assert.equal(account.payload.balance, 10);
    assert.equal(account.payload.history.filter(row => row.delta_points > 0).length, 1);
  } finally {
    if (child.exitCode === null) {
      child.kill('SIGTERM');
      await once(child, 'exit');
    }
    await new Promise((resolve, reject) => providerServer.close(error => error ? reject(error) : resolve()));
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
