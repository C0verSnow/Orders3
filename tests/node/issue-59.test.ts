import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, response, source, list } from './helpers.ts';
import { openOrders } from '../../apps/server/src/services/trading.ts';
import { Scheduler } from '../../apps/server/src/scheduler/index.ts';

function pos(contract: string, size: string) {
  return {
    contract,
    size,
    entry_price: '100',
    initial_margin: '1',
    leverage_max: '20',
    unrealised_pnl: '0',
    realised_pnl: '0',
    mark_price: '101',
  };
}

function makeSource(id: string, contract: string) {
  return { ...source, id, contract };
}

test('59 no open positions allows opening all source symbols normally', async t => {
  const created: string[] = [];
  const f = fixture(t, async (url, init) => {
    if (init.method === 'POST' && url.pathname.endsWith('/create')) {
      const body = JSON.parse(String(init.body));
      created.push(body.contract);
      return response({ code: 0, data: { id: String(100 + created.length) } });
    }
    if (url.pathname.includes('/contracts/')) return response({ name: url.pathname.split('/').at(-1), quanto_multiplier: '0.1', order_price_round: '0.5' });
    if (url.pathname.endsWith('/positions')) return response([]);
    if (url.pathname.endsWith('/list')) return response(list([]));
    return response([]);
  });

  f.storage.saveSources([
    makeSource('1', 'BTC_USDT'),
    makeSource('2', 'ETH_USDT'),
    makeSource('3', 'SOL_USDT'),
    makeSource('4', 'HYPE_USDT'),
  ]);

  const result = await openOrders(f.gate, f.storage, { kind: 'manual' });
  assert.deepEqual(created, ['BTC_USDT', 'ETH_USDT', 'SOL_USDT', 'HYPE_USDT']);
  assert.equal(result.filter(r => r.action === 'created').length, 4);
});

test('59 existing BTC position allows same-symbol opening, skips different symbols, stops pending different-symbol openings, and preserves protection/activated orders', async t => {
  const stopped: string[] = [];
  const created: string[] = [];
  const trailingOrders = [
    { id: '11', contract: 'ETH_USDT', amount: '2', activation_price: '100.5', reduce_only: false, original_status: 1, timestamp: 0 },
    { id: '12', contract: 'HYPE_USDT', amount: '2', activation_price: '100.5', reduce_only: false, original_status: 1, timestamp: 0 },
    { id: '13', contract: 'BTC_USDT', amount: '-2', activation_price: '110', reduce_only: true, original_status: 1, timestamp: 0 },
    { id: '14', contract: 'SOL_USDT', amount: '2', activation_price: '100.5', reduce_only: false, original_status: 2, timestamp: 0 },
  ];

  const f = fixture(t, async (url, init) => {
    if (init.method === 'POST' && url.pathname.endsWith('/stop')) {
      stopped.push(String(JSON.parse(String(init.body)).id));
      return response({ code: 0, data: {} });
    }
    if (init.method === 'POST' && url.pathname.endsWith('/create')) {
      const body = JSON.parse(String(init.body));
      created.push(body.contract);
      return response({ code: 0, data: { id: String(200 + created.length) } });
    }
    if (url.pathname.includes('/contracts/')) return response({ name: url.pathname.split('/').at(-1), quanto_multiplier: '0.1', order_price_round: '0.5' });
    if (url.pathname.endsWith('/positions')) return response([pos('BTC_USDT', '2')]);
    if (url.pathname.endsWith('/list')) return response(list(url.searchParams.get('page_num') === '1' ? trailingOrders : []));
    return response([]);
  });

  f.storage.saveSources([
    makeSource('1', 'BTC_USDT'),
    makeSource('2', 'ETH_USDT'),
    makeSource('3', 'SOL_USDT'),
    makeSource('4', 'HYPE_USDT'),
  ]);

  const result = await openOrders(f.gate, f.storage, { kind: 'manual' });
  assert.deepEqual(stopped, ['11', '12']);
  assert.deepEqual(created, ['BTC_USDT']);
  assert.deepEqual(
    result.filter(r => r.action === 'skipped' && r.message === '已有持仓，跳过不同币种开仓').map(r => r.contract),
    ['ETH_USDT', 'SOL_USDT', 'HYPE_USDT'],
  );
  // Protection order (13) and activated order (14) remain untouched.
  assert.equal(f.storage.trailing().find(row => row.id === '13')?.original_status, 1);
  assert.equal(f.storage.trailing().find(row => row.id === '14')?.original_status, 2);
});

test('59 multiple open positions allow all held symbols and block non-held symbols', async t => {
  const created: string[] = [];
  const f = fixture(t, async (url, init) => {
    if (init.method === 'POST' && url.pathname.endsWith('/create')) {
      const body = JSON.parse(String(init.body));
      created.push(body.contract);
      return response({ code: 0, data: { id: String(300 + created.length) } });
    }
    if (url.pathname.includes('/contracts/')) return response({ name: url.pathname.split('/').at(-1), quanto_multiplier: '0.1', order_price_round: '0.5' });
    if (url.pathname.endsWith('/positions')) return response([pos('BTC_USDT', '2'), pos('ETH_USDT', '-3')]);
    if (url.pathname.endsWith('/list')) return response(list([]));
    return response([]);
  });

  f.storage.saveSources([
    makeSource('1', 'BTC_USDT'),
    makeSource('2', 'ETH_USDT'),
    makeSource('3', 'SOL_USDT'),
  ]);

  const result = await openOrders(f.gate, f.storage, { kind: 'manual' });
  assert.deepEqual(created, ['BTC_USDT', 'ETH_USDT']);
  assert.deepEqual(
    result.filter(r => r.action === 'skipped').map(r => r.contract),
    ['SOL_USDT'],
  );
});

test('59 zero-size position rows are ignored so opening proceeds normally', async t => {
  const created: string[] = [];
  const f = fixture(t, async (url, init) => {
    if (init.method === 'POST' && url.pathname.endsWith('/create')) {
      const body = JSON.parse(String(init.body));
      created.push(body.contract);
      return response({ code: 0, data: { id: String(400 + created.length) } });
    }
    if (url.pathname.includes('/contracts/')) return response({ name: url.pathname.split('/').at(-1), quanto_multiplier: '0.1', order_price_round: '0.5' });
    if (url.pathname.endsWith('/positions')) return response([pos('BTC_USDT', '0')]);
    if (url.pathname.endsWith('/list')) return response(list([]));
    return response([]);
  });

  f.storage.saveSources([makeSource('1', 'BTC_USDT'), makeSource('2', 'ETH_USDT')]);
  await openOrders(f.gate, f.storage, { kind: 'manual' });
  assert.deepEqual(created, ['BTC_USDT', 'ETH_USDT']);
});

test('59 position check failure aborts before any stop or create write', async t => {
  let posts = 0;
  const f = fixture(t, async (url, init) => {
    if (init.method === 'POST') { posts++; return response({ code: 0, data: {} }); }
    if (url.pathname.includes('/contracts/')) return response({ name: url.pathname.split('/').at(-1), quanto_multiplier: '0.1', order_price_round: '0.5' });
    if (url.pathname.endsWith('/positions')) return response({ label: 'FORBIDDEN' }, 403);
    if (url.pathname.endsWith('/list')) return response(list(url.searchParams.get('page_num') === '1' ? [
      { id: '21', contract: 'ETH_USDT', amount: '2', activation_price: '100.5', reduce_only: false, original_status: 1, timestamp: 0 },
    ] : []));
    return response([]);
  });

  f.storage.saveSources([makeSource('1', 'BTC_USDT')]);
  await assert.rejects(openOrders(f.gate, f.storage, { kind: 'manual' }), /FORBIDDEN/);
  assert.equal(posts, 0);
  assert.equal(f.storage.intents().length, 0);
});

test('59 scheduled opening enforces same-symbol position filter', async t => {
  const start = new Date('2026-11-09T13:59:00Z').getTime();
  t.mock.timers.enable({ apis: ['Date'], now: start });
  const stopped: string[] = [];
  const created: string[] = [];

  const f = fixture(t, async (url, init) => {
    if (init.method === 'POST' && url.pathname.endsWith('/stop')) {
      stopped.push(String(JSON.parse(String(init.body)).id));
      return response({ code: 0, data: {} });
    }
    if (init.method === 'POST' && url.pathname.endsWith('/create')) {
      const body = JSON.parse(String(init.body));
      created.push(body.contract);
      return response({ code: 0, data: { id: '501' } });
    }
    if (url.pathname.includes('/contracts/')) return response({ name: url.pathname.split('/').at(-1), quanto_multiplier: '0.1', order_price_round: '0.5' });
    if (url.pathname.endsWith('/positions')) return response([pos('BTC_USDT', '5')]);
    if (url.pathname.endsWith('/list')) return response(list(url.searchParams.get('page_num') === '1' ? [
      { id: '31', contract: 'SOL_USDT', amount: '2', activation_price: '100.5', reduce_only: false, original_status: 1, timestamp: 0 },
    ] : []));
    return response([]);
  });

  f.storage.saveSources([makeSource('1', 'BTC_USDT'), makeSource('2', 'SOL_USDT')]);
  const scheduler = new Scheduler(f.config, f.dashboard);
  scheduler.update({ enabled: false, cron: '* * * * *' });
  scheduler.update({ enabled: true, cron: '0 14 * * *' }, 'opening');

  t.mock.timers.setTime(start + 60_000);
  await scheduler.tick();

  assert.equal(scheduler.snapshot().opening?.result, 'completed');
  assert.deepEqual(stopped, ['31']);
  assert.deepEqual(created, ['BTC_USDT']);
});
