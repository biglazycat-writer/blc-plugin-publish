import React, { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WeChatMPPanel, type WeChatMPPanelHandle } from './WeChatMPPanel';

const bridge = vi.hoisted(() => ({
  getWeChatMPConfig: vi.fn(), saveWeChatMPConfig: vi.fn(),
  testWeChatMPConnection: vi.fn(), detectWeChatMPEgressIP: vi.fn(), openExternal: vi.fn(),
}));
vi.mock('../../bridge/publishing-api', () => ({ publishingApi: bridge, sdk: { ui: { openExternal: bridge.openExternal } } }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'zh-CN' } }) }));

let root: Root, element: HTMLDivElement;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.clearAllMocks();
  bridge.getWeChatMPConfig.mockResolvedValue({ app_id: 'wx-one', app_secret: '', proxy_url: '', secret_configured: true });
  element = document.createElement('div');
  document.body.append(element);
  root = createRoot(element);
});
afterEach(async () => { await act(async () => root.unmount()); element.remove(); });
async function edit(input: HTMLInputElement, text: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

it('uses a top loading bar for account configuration and stops it on failure', async () => {
  let fail!: (error: Error) => void;
  bridge.getWeChatMPConfig.mockReturnValueOnce(new Promise((_resolve, reject) => { fail = reject; }));
  await act(async () => root.render(<WeChatMPPanel />));
  expect(element.querySelector('[role=progressbar]')?.getAttribute('aria-label')).toBe('wechatmp.loading');
  expect(element.textContent).toBe('');
  await act(async () => fail(new Error('账号配置读取失败')));
  expect(element.querySelector('[role=progressbar]')).toBeNull();
  expect(element.querySelector('[role=alert]')?.textContent).toBe('账号配置读取失败');
});

it('offers the material library after credentials are saved and requires saving account edits first', async () => {
  await act(async () => root.render(<WeChatMPPanel />));
  const library = [...element.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.trim() === '素材库')!;
  expect(library.disabled).toBe(false);
  await edit(element.querySelector<HTMLInputElement>('input[type=text]')!, 'wx-other');
  expect(library.disabled).toBe(true);
  expect(library.title).toBe('请先保存账号设置');
});

describe('account settings save contract', () => {
  it('groups the actions separately from the proxy field and keeps connection actions disabled for unsaved settings', async () => {
    await act(async () => root.render(<WeChatMPPanel />));
    const proxy = element.querySelector<HTMLInputElement>('input[placeholder="http://127.0.0.1:7890"]')!;
    const actions = element.querySelector('.settingsActions')!;
    expect(actions.contains(proxy)).toBe(false);
    const buttons = [...actions.querySelectorAll('button')];
    expect(buttons.map(button => button.textContent?.trim())).toEqual(['wechatmp.save', 'wechatmp.test', 'wechatmp.detect']);
    expect(buttons.every(button => button.classList.contains('lbBtn'))).toBe(true);
    expect(buttons[0].disabled).toBe(true);
    await edit(proxy, 'http://127.0.0.1:7890');
    expect(buttons[0].disabled).toBe(false);
    expect(buttons[1].disabled).toBe(true);
    expect(buttons[2].disabled).toBe(true);
    expect(element.querySelector('.settingsSectionHead button')?.classList.contains('lbBtn')).toBe(true);
  });
  it('keeps the connection test disabled but the IP check available until a secret is saved', async () => {
    bridge.getWeChatMPConfig.mockResolvedValue({ app_id: '', app_secret: '', proxy_url: '', secret_configured: false });
    await act(async () => root.render(<WeChatMPPanel />));
    const buttons = [...element.querySelectorAll<HTMLButtonElement>('.settingsActions button')];
    expect(buttons.map(button => button.textContent?.trim())).toEqual(['wechatmp.save', 'wechatmp.test', 'wechatmp.detect']);
    expect(buttons[1].disabled).toBe(true);
    expect(buttons[1].title).toBe('wechatmp.needSecret');
    expect(buttons[2].disabled).toBe(false);
    expect(buttons[2].title).toBe('wechatmp.egressOnly');
  });
  it('marks edits dirty and saves through the host save handler without retaining a secret', async () => {
    const ref = createRef<WeChatMPPanelHandle>(), changed = vi.fn();
    await act(async () => root.render(<WeChatMPPanel ref={ref} onDirtyChange={changed} />));
    const secret = element.querySelector<HTMLInputElement>('input[type=password]')!;
    expect(secret.value).toBe('');
    await edit(secret, 'new-secret');
    expect(changed).toHaveBeenLastCalledWith(true);
    bridge.saveWeChatMPConfig.mockResolvedValue({ app_id: 'wx-one', app_secret: '', proxy_url: '', secret_configured: true });
    await act(async () => { await ref.current!.save(); });
    expect(bridge.saveWeChatMPConfig.mock.calls[0][0].app_secret).toBe('new-secret');
    expect(secret.value).toBe('');
    expect(changed).toHaveBeenLastCalledWith(false);
    expect(element.textContent).not.toContain('new-secret');
  });

  it('keeps edits dirty when credential persistence fails and reports the failure to the host', async () => {
    const ref = createRef<WeChatMPPanelHandle>(), changed = vi.fn();
    await act(async () => root.render(<WeChatMPPanel ref={ref} onDirtyChange={changed} />));
    const input = element.querySelector<HTMLInputElement>('input[type=text]')!;
    await edit(input, 'wx-two');
    bridge.saveWeChatMPConfig.mockRejectedValue(new Error('credential-store unavailable'));
    await act(async () => { await expect(ref.current!.save()).rejects.toThrow('credential-store unavailable'); });
    expect(input.value).toBe('wx-two');
    expect(changed).toHaveBeenLastCalledWith(true);
    expect(element.textContent).toContain('credential-store unavailable');
  });
});

describe('发布作者', () => {
  it('adds authors, marks one as default and saves the list with the config', async () => {
    const ref = createRef<WeChatMPPanelHandle>();
    bridge.getWeChatMPConfig.mockResolvedValue({
      app_id: 'wx-one', app_secret: '', proxy_url: '', secret_configured: true,
      authors: ['大懒猫'], default_author: '大懒猫',
    });
    await act(async () => root.render(<WeChatMPPanel ref={ref} />));
    expect(element.querySelectorAll('.authorItem')).toHaveLength(1);
    expect(element.querySelector('.authorItem')?.getAttribute('data-default')).toBe('true');

    const input = element.querySelector<HTMLInputElement>('.authorAdd input')!;
    await edit(input, '  编辑部  ');
    await act(async () => element.querySelector<HTMLButtonElement>('.authorAdd button')!.click());
    expect([...element.querySelectorAll('.authorPick span')].map(node => node.textContent)).toEqual(['大懒猫', '编辑部']);

    // 点第二行的单选，默认作者跟着换
    await act(async () => element.querySelectorAll<HTMLInputElement>('.authorItem input[type=radio]')[1].click());
    expect(element.querySelectorAll('.authorItem')[1].getAttribute('data-default')).toBe('true');

    bridge.saveWeChatMPConfig.mockResolvedValue({
      app_id: 'wx-one', app_secret: '', proxy_url: '', secret_configured: true,
      authors: ['大懒猫', '编辑部'], default_author: '编辑部',
    });
    await act(async () => { await ref.current!.save(); });
    expect(bridge.saveWeChatMPConfig.mock.calls[0][0]).toMatchObject({
      authors: ['大懒猫', '编辑部'], default_author: '编辑部',
    });
  });

  it('drops the default mark when its author is removed', async () => {
    bridge.getWeChatMPConfig.mockResolvedValue({
      app_id: 'wx-one', app_secret: '', proxy_url: '', secret_configured: true,
      authors: ['大懒猫', '编辑部'], default_author: '大懒猫',
    });
    await act(async () => root.render(<WeChatMPPanel />));
    await act(async () => element.querySelectorAll<HTMLButtonElement>('.authorRemove')[0].click());
    expect([...element.querySelectorAll('.authorPick span')].map(node => node.textContent)).toEqual(['编辑部']);
    expect(element.querySelector('.authorItem')?.getAttribute('data-default')).toBeNull();
  });
});

it('reports a successful allowlist check without claiming an IP was detected, then clears it on failure', async () => {
  bridge.detectWeChatMPEgressIP.mockResolvedValueOnce({ ip: '', whitelisted: true }).mockRejectedValueOnce(new Error('connection unavailable'));
  await act(async () => root.render(<WeChatMPPanel />));
  const check = [...element.querySelectorAll<HTMLButtonElement>('.settingsActions button')].find(button => button.textContent?.includes('wechatmp.detect'))!;
  await act(async () => check.click());
  expect(element.querySelector('[role=status]')?.textContent).toBe('wechatmp.ipCheckPassed');
  expect(element.textContent).not.toContain('wechatmp.egressNotDetected');
  await act(async () => check.click());
  expect(element.querySelector('[role=alert]')?.textContent).toBe('connection unavailable');
  expect(element.textContent).not.toContain('wechatmp.ipCheckPassed');
});

it('shows a WeChat rejection even when its response has no parseable IP address', async () => {
  bridge.detectWeChatMPEgressIP.mockResolvedValue({ ip: '', whitelisted: false, message: '请检查微信 IP 白名单' });
  await act(async () => root.render(<WeChatMPPanel />));
  const check = [...element.querySelectorAll<HTMLButtonElement>('.settingsActions button')].find(button => button.textContent?.includes('wechatmp.detect'))!;
  await act(async () => check.click());
  expect(element.querySelector('[role=alert]')?.textContent).toBe('请检查微信 IP 白名单');
  expect(check.disabled).toBe(false);
});
