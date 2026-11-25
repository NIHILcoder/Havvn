import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from '../utils/i18nContext';
import Icon from './Icon';
import { FieldPicker } from './FieldPicker';

const DAY = 86_400_000;
const isoDay = (day: Date) => day.toISOString().slice(0, 10);
const monthStart = (day: Date, offset = 0) => {
  const first = new Date(day);
  first.setUTCMonth(day.getUTCMonth() + offset, 1);
  return first;
};
const localToday = () => {
  const now = new Date();
  return isoDay(new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())));
};
const keyOffsets: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

interface DateFieldProps {
  id: string;
  label: string;
  value: string;
  min?: string;
  max?: string;
  onChange: (value: string) => void;
}

export function DateField({ id, label, value, min, max, onChange }: DateFieldProps) {
  const { t, language } = useTranslation();
  const today = localToday();
  const lower = min ?? '0001-01-01';
  const upper = max ?? '9999-12-31';
  const clamp = (day: string) => day < lower ? lower : day > upper ? upper : day;
  const [active, setActive] = useState(() => clamp(value || today));
  const focusTarget = useRef<HTMLButtonElement>(null);
  const focusDay = useRef(false);
  const month = monthStart(new Date(active));
  const nextMonth = monthStart(month, 1);
  const firstWeekday = language === 'ru' ? 1 : 0;
  const leading = (month.getUTCDay() + 7 - firstWeekday) % 7;
  const days = (nextMonth.getTime() - month.getTime()) / DAY;
  const formats = useMemo(() => ({
    field: new Intl.DateTimeFormat(language, { day: '2-digit', month: '2-digit', year: '2-digit', timeZone: 'UTC' }),
    month: new Intl.DateTimeFormat(language, { month: 'long', year: 'numeric', timeZone: 'UTC' }),
    weekday: new Intl.DateTimeFormat(language, { weekday: 'short', timeZone: 'UTC' }),
    full: new Intl.DateTimeFormat(language, { dateStyle: 'full', timeZone: 'UTC' }),
  }), [language]);
  useLayoutEffect(() => {
    if (!focusDay.current) return;
    focusDay.current = false;
    focusTarget.current?.focus({ preventScroll: true });
  }, [active]);

  return <FieldPicker id={id} label={value ? `${label} · ${formats.full.format(new Date(value))}` : label}
    className="date-field-trigger" panelClassName="field-picker--date"
    trigger={<><Icon name="calendar" size={14} /><span>{value ? formats.field.format(new Date(value)) : t('picker.date.placeholder')}</span></>}
    onOpen={() => setActive(clamp(value || today))}>
    {close => <>
      <div className="field-picker-date-head">
        <button type="button" className="field-picker-icon" aria-label={t('picker.date.previous')} disabled={month.getTime() <= new Date(lower).getTime()}
          onClick={() => setActive(clamp(isoDay(monthStart(month, -1))))}><Icon name="chevron-left" size={16} /></button>
        <strong aria-live="polite">{formats.month.format(month)}</strong>
        <button type="button" className="field-picker-icon" aria-label={t('picker.date.next')} disabled={nextMonth.getTime() > new Date(upper).getTime()}
          onClick={() => setActive(clamp(isoDay(nextMonth)))}><Icon name="chevron-right" size={16} /></button>
      </div>
      <div className="field-picker-calendar" onKeyDown={event => {
        if (event.target !== focusTarget.current) return;
        const offset = keyOffsets[event.key];
        if (!offset) return;
        event.preventDefault();
        const timestamp = new Date(active).getTime() + offset * DAY;
        const next = isoDay(new Date(Math.max(Date.parse(lower), Math.min(Date.parse(upper), timestamp))));
        if (next !== active) { focusDay.current = true; setActive(next); }
      }}>
        {Array.from({ length: 7 }, (_, index) => <span key={index} className="field-picker-weekday" aria-hidden="true">
          {formats.weekday.format(new Date(Date.UTC(2024, 0, 7 + firstWeekday + index)))}
        </span>)}
        {Array.from({ length: leading }, (_, index) => <span key={`gap-${index}`} />)}
        {Array.from({ length: days }, (_, index) => {
          const date = new Date(month.getTime() + index * DAY);
          const day = isoDay(date);
          return <button key={day} type="button" ref={day === active ? focusTarget : undefined}
            data-picker-focus={day === active ? '' : undefined} tabIndex={day === active ? 0 : -1}
            className="field-picker-day" aria-label={formats.full.format(date)} aria-pressed={day === value}
            aria-current={day === today ? 'date' : undefined} disabled={day < lower || day > upper}
            onClick={() => { onChange(day); close(); }}>{index + 1}</button>;
        })}
      </div>
      {value && <button type="button" className="field-picker-action" onClick={() => { onChange(''); close(); }}>{t('picker.date.clear')}</button>}
    </>}
  </FieldPicker>;
}
