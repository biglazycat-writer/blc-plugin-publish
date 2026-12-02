import { randomUUID } from 'node:crypto';
import type { createPublishingStore } from './publishing-store.js';
import { WeChatError, type WeChatClient } from './wechat.js';

type Store = Pick<Awaited<ReturnType<typeof createPublishingStore>>, 'load' | 'save'>;
type PublicationClient = Pick<WeChatClient, 'appID' | 'token' | 'submitPublication' | 'publicationStatus'>;
type State = 'queued' | 'submitting' | 'processing' | 'published' | 'failed' | 'uncertain' | 'cancelled';
type Plan = {
  id: string;
  appID: string;
  title: string;
  draftID: string;
  at: string;
  state: State;
  publishID?: string;
  articleID?: string;
  message?: string;
};

export function publicationTime(value: unknown, now = Date.now()): string {
  const time = typeof value === 'string' ? Date.parse(value) : NaN;
  if (!Number.isFinite(time) || time <= now) throw Error('请选择未来的发表时间');
  return new Date(time).toISOString();
}

export async function createPublicationSchedule(store: Store) {
  const file = 'publication-schedule.json';
  let plans = await store.load<Plan[]>(file, []);
  if (plans.some(plan => plan.state === 'submitting')) {
    plans = plans.map(plan => plan.state === 'submitting' ? {
      ...plan, state: 'uncertain', message: '提交期间应用退出，请在公众号后台核对发表记录。',
    } : plan);
    await store.save(file, plans);
  }

  let writes: Promise<unknown> = Promise.resolve();
  const write = <T>(change: (items: Plan[]) => T): Promise<T> => {
    const job = writes.then(async () => {
      const next = plans.map(plan => ({ ...plan }));
      const result = change(next);
      await store.save(file, next);
      plans = next;
      return result;
    });
    writes = job.catch(() => {});
    return job;
  };
  const update = (id: string, fields: Partial<Plan>) => write(items => {
    const plan = items.find(item => item.id === id);
    if (plan) Object.assign(plan, fields);
    return plan;
  });
  let running = false;

  return {
    list: (appID: string) => plans.filter(plan => plan.appID === appID).slice().reverse().slice(0, 200),
    add: (input: Pick<Plan, 'appID' | 'title' | 'draftID' | 'at'>) => write(items => {
      const plan: Plan = { ...input, id: randomUUID(), state: 'queued' };
      items.push(plan);
      return plan;
    }),
    cancel: (id: string, appID: string) => write(items => {
      const plan = items.find(item => item.id === id && item.appID === appID);
      if (!plan || plan.state !== 'queued') throw Error('这项计划已开始处理或不存在');
      plan.state = 'cancelled';
      return plan;
    }),
    async tick(client: PublicationClient, signal: AbortSignal, now = Date.now()) {
      if (running) return;
      running = true;
      try {
        const pending = plans.filter(plan => plan.appID === client.appID &&
          (plan.state === 'processing' || plan.state === 'queued' && Date.parse(plan.at) <= now));
        for (const plan of pending) {
          signal.throwIfAborted();
          if (plan.state === 'processing' && plan.publishID) {
            try {
              const result = await client.publicationStatus(plan.publishID, signal);
              if (result.state !== 'processing') await update(plan.id, result);
            } catch (error) {
              if (signal.aborted) signal.throwIfAborted();
              // A status lookup can be retried without submitting the draft again.
            }
            continue;
          }
          // Token failure happens before submission. Leave the plan queued so
          // fixing the account or network can resume it without any ambiguity.
          await client.token(signal);
          const claimed = await write(items => {
            const current = items.find(item => item.id === plan.id);
            if (current?.state !== 'queued') return false;
            current.state = 'submitting';
            return true;
          });
          if (!claimed) continue;
          let publishID: string;
          try {
            publishID = await client.submitPublication(plan.draftID, signal);
          } catch (error) {
            await update(plan.id, {
              state: error instanceof WeChatError ? 'failed' : 'uncertain',
              message: error instanceof WeChatError ? error.message : '提交结果待核实，请在公众号后台检查发表记录。',
            });
            continue;
          }
          await update(plan.id, { state: 'processing', publishID });
        }
      } finally {
        running = false;
      }
    },
  };
}
