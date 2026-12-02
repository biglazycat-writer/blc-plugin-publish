import test from 'node:test';
import assert from 'node:assert/strict';
import { createPublicationSchedule, publicationTime } from '../dist/publication-schedule.js';

const now = Date.parse('2026-12-01T12:00:00Z');
const at = new Date(now + 60000).toISOString();
const signal = AbortSignal.timeout(10000);
const input = { appID: 'one', title: '文章', draftID: 'draft', at };

function storeFixture(results = []) {
  return {
    load: async () => structuredClone(results),
    save: async (_, value) => { results = structuredClone(value); },
  };
}

test('scheduled publication is scoped to its account and persisted across activation', async () => {
  const store = storeFixture();
  let schedule = await createPublicationSchedule(store);
  const first = await schedule.add(input);
  const cancelled = await schedule.add({ ...input, draftID: 'cancelled' });
  assert.equal((await schedule.cancel(cancelled.id, 'one')).state, 'cancelled');
  await assert.rejects(schedule.cancel(first.id, 'other'), /不存在/);
  schedule = await createPublicationSchedule(store);
  let submissions = 0;
  const client = {
    appID:'one',
    token: async () => 'test',
    submitPublication: async draft => { submissions++; assert.equal(draft, 'draft'); return 'published-job'; },
    publicationStatus: async id => { assert.equal(id, 'published-job'); return { state: 'published', articleID: 'article' }; },
  };
  await schedule.tick(client, signal, now);
  await schedule.tick({ ...client, appID: 'other' }, signal, now + 60000);
  assert.equal(submissions, 0);
  await Promise.all([schedule.tick(client, signal, now + 60000), schedule.tick(client, signal, now + 60000)]);
  assert.equal(submissions, 1);
  assert.equal(schedule.list('one').find(item => item.id === first.id).state, 'processing');
  schedule = await createPublicationSchedule(store);
  await schedule.tick(client, signal, now + 61000);
  assert.equal(submissions, 1);
  assert.equal(schedule.list('one').find(item => item.id === first.id).articleID, 'article');
});

test('uncertain publication is recovered without submitting twice', async () => {
  assert.throws(() => publicationTime(new Date(now).toISOString(), now), /未来/);
  const store = storeFixture([{ ...input, id: 'interrupted', state: 'submitting' }]);
  const schedule = await createPublicationSchedule(store);
  const other = await schedule.add({ ...input, draftID: 'network-error' });
  let submissions = 0;
  const client = {
    appID: 'one', token: async () => 'token',
    submitPublication: async () => { submissions++; throw Error('connection lost'); },
  };
  await schedule.tick(client, signal, now + 60000);
  await schedule.tick(client, signal, now + 120000);
  assert.equal(submissions, 1);
  assert.equal(schedule.list('one').find(item => item.id === other.id).state, 'uncertain');
  assert.equal(schedule.list('one').find(item => item.id === 'interrupted').state, 'uncertain');
});
