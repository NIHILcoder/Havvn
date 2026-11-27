import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { RoomTransfer } from '../../../shared/types';
import messages from '../../i18n/ru.json';
import { RoomReceiveActivity } from './RoomReceiveActivity';

vi.mock('../../utils/i18nContext', () => ({ useTranslation: () => ({ t: (key: keyof typeof messages) => messages[key] }) }));

function transfer(phase: RoomTransfer['phase'], downSpeed = 0): RoomTransfer {
  return { fileId: 'fixture', phase, downSpeed, peers: 0, progress: 0, status: 'queued', haveLocally: false };
}

describe('room receive activity', () => {
  it('shows the queue and both active stages without guessing a percentage', () => {
    const html = renderToStaticMarkup(<RoomReceiveActivity room={{
      transfers: { a: transfer('verifying'), b: transfer('downloading', 256), c: transfer('queued') },
      receiveQueue: { waiting: 115, active: 2, waitingBytes: 115 * 256 * 1024, concurrency: 2 },
    }} />);
    expect(html).toContain('В очереди 115 · Скачивание 1 · Проверка 1');
    expect(html).toContain('role="progressbar"');
    expect(html).not.toContain('aria-valuenow');
  });

  it('keeps the status visible when no data or no key is available', () => {
    const stalled = renderToStaticMarkup(<RoomReceiveActivity room={{ transfers: { a: transfer('downloading') } }} />);
    expect(stalled).toContain('Ожидание данных 1');
    expect(stalled).toContain('Данные пока не поступают');
    expect(stalled).not.toContain('role="progressbar"');
    const key = renderToStaticMarkup(<RoomReceiveActivity room={{ transfers: { a: transfer('waiting-key') } }} />);
    expect(key).toContain('Ожидание ключа 1');
    expect(key).not.toContain('role="progressbar"');
  });

  it('leaves manually available and paused files out of the activity banner', () => {
    expect(renderToStaticMarkup(<RoomReceiveActivity room={{ transfers: { a: transfer('queued'), b: transfer('paused') } }} />)).toBe('');
  });
});
