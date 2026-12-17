import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import ts from 'typescript';
import * as roles from '../roles.ts';
import { claimNewStaffDigitalDp } from '../digitalDpAlert.ts';
import type { UnverifiedDigitalDpStatus } from '../../hooks/useFloorAction.ts';

const readSource = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');

// Load the actual mobile components and hooks with the native modules replaced
// by spies. Node can exercise the production JSX and effects without a device.
function load<T>(file: string, modules: Record<string, unknown>): T {
  const { outputText } = ts.transpileModule(readSource(file), {
    fileName: file,
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  runInNewContext(outputText, { exports, require: (name: string) => {
    assert.ok(Object.hasOwn(modules, name), `Missing test module ${name}`);
    return modules[name];
  } });
  return exports as T;
}

type Element = { type: unknown; props: { children?: unknown; onPress?: () => void } };
function elements(node: unknown): Element[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object' || !('props' in node)) return [];
  const element = node as Element;
  return [element, ...elements(element.props.children)];
}

function createRenderer(renderShell: () => Element) {
  const slots: { value?: unknown; deps?: readonly unknown[]; cleanup?: () => void }[] = [];
  let index = 0;
  let effects: (() => void)[] = [];
  return {
    useState(initial: unknown) {
      const slot = slots[index++] ?? { value: typeof initial === 'function' ? initial() : initial };
      slots[index - 1] = slot;
      return [slot.value, (next: unknown) => { slot.value = typeof next === 'function' ? next(slot.value) : next; }];
    },
    useRef(initial: unknown) {
      return this.useState({ current: initial })[0];
    },
    useEffect(effect: () => void | (() => void), deps: readonly unknown[]) {
      const slot = slots[index++] ?? {};
      slots[index - 1] = slot;
      if (!slot.deps || deps.some((dep, i) => !Object.is(dep, slot.deps![i]))) {
        effects.push(() => {
          slot.cleanup?.();
          slot.cleanup = effect() || undefined;
          slot.deps = deps;
        });
      }
    },
    render(replayEffects = false) {
      index = 0;
      effects = [];
      if (replayEffects) for (const slot of slots) slot.deps = undefined;
      const tree = renderShell();
      for (const effect of effects) effect();
      return tree;
    },
    close() { for (const slot of slots) slot.cleanup?.(); },
  };
}

const emptyStatus: UnverifiedDigitalDpStatus = {
  unverifiedDigitalDpCount: 0, latestPaymentLogId: null,
  latestStaffPaymentLogId: null, latestUnverifiedStaffPaymentLogId: null,
};
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

async function start(allowNotifications = true) {
  const client = new QueryClient();
  const blockingAlerts: string[] = [];
  const localNotifications: string[] = [];
  const phases: string[] = [];
  let status = { ...emptyStatus };
  let receiptOpen = false;
  let queryOptions!: { queryKey: readonly unknown[]; queryFn: () => Promise<UnverifiedDigitalDpStatus>; refetchInterval: number };
  let renderer: ReturnType<typeof createRenderer>;
  const auth = {
    user: { role: 'Owner', username: 'owner' },
    token: 'owner-session', isAuthenticated: true, isOwner: true, apiEnv: 'local', logout() {},
  };
  const context = { useAuth: () => auth };
  const react = {
    useCallback: <T,>(fn: T) => fn,
    useMemo: (fn: () => unknown) => fn(),
    useState: (initial: unknown) => renderer.useState(initial),
    useRef: (initial: unknown) => renderer.useRef(initial),
    useEffect: (effect: () => void | (() => void), deps: readonly unknown[]) => renderer.useEffect(effect, deps),
  };
  const reactQuery = {
    useQueryClient: () => client,
    useQuery: (options: typeof queryOptions) => {
      queryOptions = options;
      return { data: client.getQueryData(options.queryKey) };
    },
    useMutation: (options: { mutationFn: (payload: unknown) => Promise<unknown>; onSuccess: () => Promise<void> }) => ({
      async mutateAsync(payload: unknown) {
        const result = await options.mutationFn(payload);
        await options.onSuccess();
        return result;
      },
    }),
  };
  const api = {
    __esModule: true,
    default: {
      async get(path: string) {
        assert.equal(path, '/logistics/downpayments/unverified-digital-status');
        return { data: { ...status } };
      },
      async post(path: string, payload: { downpaymentMethod: string; downpayment: number }) {
        assert.equal(path, '/orders');
        assert.equal(payload.downpaymentMethod, 'GCash');
        assert.ok(payload.downpayment > 0);
        phases.push('POS submitted Owner GCash deposit');
        status = { ...status, unverifiedDigitalDpCount: status.unverifiedDigitalDpCount + 1, latestPaymentLogId: 100 };
        return { data: { id: 1 } };
      },
    },
    getActiveToken: () => auth.token,
    getApiEnvironment: () => auth.apiEnv,
  };
  const native = {
    Alert: { alert: (title: string) => blockingAlerts.push(title) },
    Platform: { OS: 'android' }, Keyboard: { dismiss() {} },
    StyleSheet: { create: (styles: unknown) => styles },
    Pressable: 'Pressable', View: 'View', Text: 'Text',
  };
  const notifications = {
    setNotificationHandler() {}, setNotificationChannelAsync: async () => {},
    getPermissionsAsync: async () => ({ status: allowNotifications ? 'granted' : 'denied' }),
    requestPermissionsAsync: async () => ({ status: 'denied' }),
    getAllScheduledNotificationsAsync: async () => ['daily-defrost', 'daily-deposit']
      .map((operationalReminder) => ({ content: { data: { operationalReminder } } })),
    scheduleNotificationAsync: async ({ content }: { content: { title: string } }) => localNotifications.push(content.title),
    AndroidImportance: { MAX: 5 },
  };
  const floorAction = load<{ useUnverifiedDigitalDpStatusQuery: () => unknown }>('../../hooks/useFloorAction.ts', {
    '../context/AuthContext': context, '@tanstack/react-query': reactQuery, '../services/apiClient': api,
  });
  const pos = load<{ useCreateOrderMutation: () => { mutateAsync(payload: object): Promise<unknown> } }>('../../hooks/usePos.ts', {
    react, '@tanstack/react-query': reactQuery, '../services/apiClient': api, '../utils/similarityHelper': {},
  });
  const notificationHook = load('../../hooks/useNotifications.ts', {
    react, '@tanstack/react-query': reactQuery, 'react-native': native,
    expo: { isRunningInExpoGo: () => false }, 'expo-notifications': notifications,
    '../context/AuthContext': context, '../services/apiClient': api,
    '../utils/digitalDpAlert': { claimNewStaffDigitalDp },
  });
  function jsx(type: unknown, props: Element['props']) { return { type, props }; }
  const PosScreen = () => jsx('PosScreen', { children: receiptOpen ? 'Confirmation receipt' : 'New POS order entry' });
  const shell = load<{ default: () => Element }>('../../components/MainShell.tsx', {
    react, 'react/jsx-runtime': { jsx, jsxs: jsx }, 'react-native': native, 'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView' },
    '../context/AuthContext': context, '../screens/PosScreen': { __esModule: true, default: PosScreen },
    '../screens/OrdersScreen': { __esModule: true, default: 'OrdersScreen' },
    '../screens/SlotsScreen': { __esModule: true, default: 'SlotsScreen' },
    '../screens/DrawerScreen': { __esModule: true, default: 'DrawerScreen' },
    '../utils/roles': roles, '../hooks/useNotifications': notificationHook,
    '../hooks/useFloorAction': {
      ...floorAction, useDefrostRosterQuery: () => ({}), usePendingOwnerConfirmationsQuery: () => ({}),
    },
  });

  floorAction.useUnverifiedDigitalDpStatusQuery();
  const observer = new QueryObserver(client, queryOptions);
  const unsubscribe = observer.subscribe(() => {});
  await observer.refetch();
  const first = createRenderer(shell.default);
  const second = createRenderer(shell.default);
  const render = (instance = first, replayEffects = false) => {
    renderer = instance;
    return instance.render(replayEffects);
  };
  render();
  await flush();
  render();

  return {
    auth, client, blockingAlerts, localNotifications, phases, render, second,
    openPos() {
      const nav = elements(render()).find((node) => node.type === 'Pressable'
        && elements(node.props.children).some((child) => child.props.children === 'New POS'));
      assert.ok(nav?.props.onPress);
      nav.props.onPress();
      return render();
    },
    async submitOwnerOrder() {
      await pos.useCreateOrderMutation().mutateAsync({ downpaymentMethod: 'GCash', downpayment: 500 });
      render();
      phases.push('Confirmation receipt opened');
      receiptOpen = true;
      return render();
    },
    banner(tree: Element) {
      return elements(tree).find((node) => node.type === 'Text' && Array.isArray(node.props.children)
        && node.props.children.includes(' digital DP to verify · DP & Walk-In Tracker →'))?.props.children;
    },
    receiptIsOpen(tree: Element) {
      return elements(tree).some((node) => node.type === PosScreen && PosScreen().props.children === 'Confirmation receipt');
    },
    setStatus(next: UnverifiedDigitalDpStatus) { status = next; },
    invalidate: () => client.invalidateQueries({ queryKey: ['dashboard'] }),
    async poll15Seconds() {
      assert.equal(queryOptions.refetchInterval, 15_000);
      await observer.refetch();
    },
    close() { unsubscribe(); first.close(); second.close(); client.clear(); },
  };
}

const staffPayment = (id: number, count: number): UnverifiedDigitalDpStatus => ({
  unverifiedDigitalDpCount: count, latestPaymentLogId: id,
  latestStaffPaymentLogId: id, latestUnverifiedStaffPaymentLogId: id,
});

test('Owner POS GCash submission, receipt, mutation invalidation and poll do not show a digital DP alert', async (t) => {
  const mobile = await start();
  t.after(mobile.close);
  mobile.openPos();
  const receipt = await mobile.submitOwnerOrder();
  assert.ok(mobile.receiptIsOpen(receipt));
  assert.equal((mobile.banner(receipt) as unknown[])[0], 1);
  await Promise.all([mobile.invalidate(), mobile.poll15Seconds()]);
  mobile.render();
  await flush();
  assert.deepEqual(mobile.phases, ['POS submitted Owner GCash deposit', 'Confirmation receipt opened']);
  assert.deepEqual(mobile.blockingAlerts, []);
  assert.deepEqual(mobile.localNotifications, []);
  const posSource = readSource('../../screens/PosScreen.tsx');
  assert.match(posSource, /await createOrderMutation\.mutateAsync[\s\S]*?setCreatedReceiptOrder\(receiptData\)/);
  assert.match(posSource, /<Modal\s+visible=\{Boolean\(createdReceiptOrder\)\}/);
});

test('staff payments update the Owner banner during POS entry and the receipt with no blocking prompts', async (t) => {
  const mobile = await start(false);
  t.after(mobile.close);
  mobile.openPos();
  mobile.setStatus(staffPayment(95, 1));
  await mobile.poll15Seconds();
  assert.equal((mobile.banner(mobile.render()) as unknown[])[0], 1);
  await mobile.submitOwnerOrder();
  mobile.setStatus(staffPayment(101, 3));
  await mobile.poll15Seconds();
  const receipt = mobile.render();
  assert.ok(mobile.receiptIsOpen(receipt));
  assert.equal((mobile.banner(receipt) as unknown[])[0], 3);
  await flush();
  assert.deepEqual(mobile.blockingAlerts, []);
  assert.deepEqual(mobile.localNotifications, []);
});

test('staff payment on Orders schedules one notification across refetch, poll and duplicate observers', async (t) => {
  const mobile = await start();
  t.after(mobile.close);
  mobile.render(mobile.second);
  await flush();
  mobile.render(mobile.second);
  mobile.setStatus(staffPayment(101, 1));
  await Promise.all([mobile.invalidate(), mobile.poll15Seconds()]);
  mobile.render();
  mobile.render(mobile.second);
  mobile.render(mobile.second, true);
  await flush();
  assert.deepEqual(mobile.blockingAlerts, []);
  assert.deepEqual(mobile.localNotifications, ['New digital downpayment']);

  mobile.setStatus({ ...emptyStatus, latestStaffPaymentLogId: 101 });
  await mobile.invalidate();
  mobile.render();
  mobile.setStatus(staffPayment(101, 1));
  await mobile.poll15Seconds();
  mobile.render();
  mobile.auth.token = 'next-owner-session';
  mobile.render();
  await flush();
  assert.deepEqual(mobile.localNotifications, ['New digital downpayment']);
});
