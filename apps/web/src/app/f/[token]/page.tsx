'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useParams } from 'next/navigation';
import { AuthCard, Message, fieldStyle, primaryButtonStyle } from '../../../components/auth-card';
import { API } from '../../../lib/auth';
import { buildSubmission, checkRequired, evaluateRules, type FieldDef, type FormValues, type Rule } from '../../../lib/form-render';

type PublicForm = { state: 'OPEN' | 'NOT_OPEN' | 'CLOSED' | 'FULL' | 'REVOKED'; title: string | null; opensAt: string | null; closesAt: string | null; schema: { fields: FieldDef[]; rules: Rule[] } | null };

const CLOSED_MESSAGES: Record<string, string> = {
  NOT_OPEN: 'این فرم هنوز باز نشده است.',
  CLOSED: 'مهلت پاسخ‌دهی به این فرم تمام شده است.',
  FULL: 'ظرفیت پاسخ‌دهی این فرم تکمیل شده است.',
  REVOKED: 'این فرم دیگر در دسترس نیست.',
};

export default function PublicFormPage() {
  const params = useParams<{ token: string }>();
  const token = params?.token ?? '';
  const [form, setForm] = useState<PublicForm | null>(null);
  const [loadError, setLoadError] = useState('');
  const [values, setValues] = useState<FormValues>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState('');
  const [trap, setTrap] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  useEffect(() => {
    if (!token) return;
    void (async () => {
      try {
        const response = await window.fetch(`${API}/public/forms/${encodeURIComponent(token)}`, { cache: 'no-store' });
        if (response.status === 404) return setLoadError('این پیوند فرم معتبر نیست.');
        if (response.status === 429) return setLoadError('درخواست‌ها بیش از حد مجاز است. کمی بعد دوباره تلاش کنید.');
        if (!response.ok) return setLoadError('بارگذاری فرم ناموفق بود.');
        setForm(await response.json());
      } catch {
        setLoadError('ارتباط با سرور برقرار نشد.');
      }
    })();
  }, [token]);

  const set = (name: string, value: unknown) => setValues(current => ({ ...current, [name]: value }));

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!form?.schema) return;
    const { fields, rules } = form.schema;
    const found = checkRequired(fields, rules, values);
    setErrors(found);
    setServerError('');
    if (Object.keys(found).length) return;
    setBusy(true);
    try {
      const response = await window.fetch(`${API}/public/forms/${encodeURIComponent(token)}/submissions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data: buildSubmission(fields, rules, values), website: trap }),
      });
      if (response.ok) { setSent(true); return; }
      if (response.status === 410) setServerError('این فرم دیگر پاسخ نمی‌پذیرد.');
      else if (response.status === 429) setServerError('پاسخ‌های بیش از حد مجاز از این شبکه ثبت شده است. بعداً تلاش کنید.');
      else {
        const body = await response.json().catch(() => null);
        const message = body?.message;
        setServerError(Array.isArray(message) ? message.join('، ') : typeof message === 'string' ? message : 'ثبت پاسخ ناموفق بود.');
      }
    } catch {
      setServerError('ارتباط با سرور برقرار نشد.');
    } finally {
      setBusy(false);
    }
  }

  if (loadError) return <AuthCard title="فرم"><Message kind="error">{loadError}</Message></AuthCard>;
  if (!form) return <AuthCard title="فرم"><p style={{ margin: 0, color: '#667085' }}>در حال بارگذاری…</p></AuthCard>;
  if (form.state !== 'OPEN' || !form.schema) {
    return <AuthCard title={form.title ?? 'فرم'}><Message kind="error">{CLOSED_MESSAGES[form.state] ?? 'این فرم در دسترس نیست.'}</Message></AuthCard>;
  }
  if (sent) return <AuthCard title={form.title ?? 'فرم'}><Message kind="success">پاسخ شما ثبت شد. سپاسگزاریم.</Message></AuthCard>;

  const { fields, rules } = form.schema;
  const { isShown, required } = evaluateRules(fields, rules, values);

  return (
    <AuthCard title={form.title ?? 'فرم'} subtitle={form.closesAt ? `مهلت پاسخ: ${new Date(form.closesAt).toLocaleString('fa-IR')}` : undefined}>
      <form onSubmit={submit} noValidate style={{ display: 'grid', gap: 14 }}>
        {fields.filter(field => isShown(field.name)).map(field => {
          const star = required.has(field.name) ? ' *' : '';
          const error = errors[field.name];
          const common = { id: `f-${field.name}`, style: fieldStyle, 'aria-invalid': Boolean(error) } as const;
          let control;
          if (field.type === 'textarea') control = <textarea {...common} rows={4} maxLength={field.maxLength} value={(values[field.name] as string) ?? ''} onChange={e => set(field.name, e.target.value)} />;
          else if (field.type === 'number') control = <input {...common} type="number" inputMode="decimal" min={field.min} max={field.max} value={(values[field.name] as string) ?? ''} onChange={e => set(field.name, e.target.value)} dir="ltr" />;
          else if (field.type === 'date') control = <input {...common} type="text" inputMode="numeric" placeholder="۱۴۰۵/۰۸/۲۰ یا 2026-11-11" value={(values[field.name] as string) ?? ''} onChange={e => set(field.name, e.target.value)} dir="ltr" />;
          else if (field.type === 'email') control = <input {...common} type="email" maxLength={field.maxLength ?? 190} value={(values[field.name] as string) ?? ''} onChange={e => set(field.name, e.target.value)} dir="ltr" />;
          else if (field.type === 'select') control = (
            <select {...common} value={(values[field.name] as string) ?? ''} onChange={e => set(field.name, e.target.value)}>
              <option value="">— انتخاب کنید —</option>
              {(field.options ?? []).map(option => <option key={option} value={option}>{option}</option>)}
            </select>
          );
          else if (field.type === 'multiselect') {
            const chosen = (values[field.name] as string[] | undefined) ?? [];
            control = (
              <div style={{ display: 'grid', gap: 6 }}>
                {(field.options ?? []).map(option => (
                  <label key={option} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <input type="checkbox" checked={chosen.includes(option)} onChange={e => set(field.name, e.target.checked ? [...chosen, option] : chosen.filter(item => item !== option))} /> {option}
                  </label>
                ))}
              </div>
            );
          } else if (field.type === 'checkbox') control = <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}><input type="checkbox" checked={values[field.name] === true} onChange={e => set(field.name, e.target.checked)} /> بله</label>;
          else control = <input {...common} type="text" maxLength={field.maxLength} value={(values[field.name] as string) ?? ''} onChange={e => set(field.name, e.target.value)} />;
          return (
            <div key={field.name} style={{ display: 'grid', gap: 6 }}>
              <label htmlFor={`f-${field.name}`}>{field.label}{star}</label>
              {control}
              {error && <small role="alert" style={{ color: '#b42318' }}>{error}</small>}
            </div>
          );
        })}
        {/* Honeypot: invisible to people, tempting to bots. */}
        <div aria-hidden="true" style={{ position: 'absolute', insetInlineStart: '-10000px', width: 1, height: 1, overflow: 'hidden' }}>
          <label>وب‌سایت<input tabIndex={-1} autoComplete="off" value={trap} onChange={e => setTrap(e.target.value)} /></label>
        </div>
        {serverError && <Message kind="error">{serverError}</Message>}
        <button type="submit" disabled={busy} style={primaryButtonStyle}>{busy ? 'در حال ارسال…' : 'ارسال پاسخ'}</button>
      </form>
    </AuthCard>
  );
}
