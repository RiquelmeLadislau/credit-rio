import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_TOAST_DURATIONS,
  computeProgressRatio,
  computeRemainingMs,
  deriveToastMeta,
  dismissToast,
  enqueueToast,
  pauseToast,
  pruneExpiredToasts,
  resumeToast,
  type ToastItem,
} from './toastQueue';

test('deriveToastMeta classifies payment, sale, backup, export, and error notifications', () => {
  const pay = deriveToastMeta('Pagamento registrado (REC-001).', 'success');
  assert.equal(pay.iconKind, 'payment');
  assert.equal(pay.title, 'Pagamento registrado');
  assert.equal(pay.durationMs, DEFAULT_TOAST_DURATIONS.success);

  const sale = deriveToastMeta('Venda CRD-2026-0001 confirmada e parcelas geradas.', 'success');
  assert.equal(sale.iconKind, 'sale');
  assert.equal(sale.title, 'Venda confirmada');

  const backup = deriveToastMeta('Backup "snap.db" salvo com sucesso.', 'success');
  assert.equal(backup.iconKind, 'backup');
  assert.equal(backup.title, 'Backup concluído');

  const exp = deriveToastMeta('Relatório exportado em PDF com sucesso.', 'success');
  assert.equal(exp.iconKind, 'export');
  assert.equal(exp.title, 'Relatório pronto');

  const err = deriveToastMeta('CPF já cadastrado no sistema.', 'error');
  assert.equal(err.iconKind, 'error');
  assert.equal(err.title, 'Não foi possível concluir');
  assert.equal(err.durationMs, DEFAULT_TOAST_DURATIONS.error);
});

test('enqueueToast caps stack to maxVisible and deduplicates rapid identical bursts', () => {
  let queue: ToastItem[] = [];
  queue = enqueueToast(queue, { id: 't1', message: 'Ação 1', now: 1000, maxVisible: 3 });
  queue = enqueueToast(queue, { id: 't2', message: 'Ação 2', now: 1200, maxVisible: 3 });
  queue = enqueueToast(queue, { id: 't3', message: 'Ação 3', now: 1400, maxVisible: 3 });
  queue = enqueueToast(queue, { id: 't4', message: 'Ação 4', now: 1600, maxVisible: 3 });

  assert.equal(queue.length, 3);
  assert.deepEqual(
    queue.map((t) => t.id),
    ['t2', 't3', 't4'],
  );

  // Duplicate identical message within 600ms replaces instead of stacking
  queue = enqueueToast(queue, { id: 't5', message: 'Ação 4', now: 1800, maxVisible: 3 });
  assert.equal(queue.length, 3);
  assert.equal(queue[2].id, 't5');
});

test('pauseToast and resumeToast accurately freeze and resume remaining countdown time', () => {
  let queue = enqueueToast([], {
    id: 't1',
    message: 'Teste de temporizador',
    tone: 'success',
    options: { durationMs: 4000 },
    now: 1000,
  });

  assert.equal(computeRemainingMs(queue[0], 2000), 3000);
  assert.equal(computeProgressRatio(queue[0], 2000), 0.75);

  queue = pauseToast(queue, 't1', 2500);
  assert.equal(queue[0].paused, true);
  assert.equal(computeRemainingMs(queue[0], 2500), 2500);
  // Time continues passing externally, but paused timer stays frozen at 2500ms
  assert.equal(computeRemainingMs(queue[0], 10000), 2500);

  queue = resumeToast(queue, 't1', 10000);
  assert.equal(queue[0].paused, false);
  assert.equal(computeRemainingMs(queue[0], 11000), 1500);
  assert.equal(pruneExpiredToasts(queue, 12499).length, 1);
  assert.equal(pruneExpiredToasts(queue, 12500).length, 0);
});

test('dismissToast removes only the matching toast item', () => {
  let queue = enqueueToast([], { id: 't1', message: 'Primeiro', now: 1000 });
  queue = enqueueToast(queue, { id: 't2', message: 'Segundo', tone: 'error', now: 1100 });
  queue = dismissToast(queue, 't1');

  assert.equal(queue.length, 1);
  assert.equal(queue[0].id, 't2');
});
