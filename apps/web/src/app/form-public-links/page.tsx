'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AuthCard, Message, buttonStyle, dangerButtonStyle, fieldStyle, primaryButtonStyle } from '../../components/auth-card';
import { apiError, authedFetch } from '../../lib/auth';

type Named = { id: string; name?: string; title?: string };
type Version = { id: string; status?: string; version?: number; versionNumber?: number };
type Link = { id: string; title: string | null; state: string; opensAt: string | null; closesAt: string | null; maxSubmissions: number | null; submissionCount: number; createdAt: string };
type Submission = { id: string; data: Record<string, unknown>; submittedAt: string };

const label = (item: Named) => item.name ?? item.title ?? item.id;
const when = (value: string | null) => (value ? new Date(value).toLocaleString('fa-IR') : '—');
const STATES: Record<string, string> = { OPEN: 'باز', NOT_OPEN: 'هنوز باز نشده', CLOSED: 'بسته', FULL: 'ظرفیت تکمیل', REVOKED: 'لغوشده' };

async function call<T>(path: string, init: RequestInit = {}): Promise<{ data?: T; error?: string }> {
  try {
    const response = await authedFetch(path, init);
    if (response.status === 403) return { error: 'شما اجازه انجام این کار را ندارید.' };
    if (!response.ok) return { error: await apiError(response, 'درخواست ناموفق بود.') };
    const text = await response.text();
    return { data: text ? (JSON.parse(text) as T) : undefined };
  } catch {
    return { error: 'ارتباط با سرور برقرار نشد.' };
  }
}

export default function PublicLinksPage() {
  const [organizations, setOrganizations] = useState<Named[]>([]);
  const [organizationId, setOrganizationId] = useState('');
  const [forms, setForms] = useState<Named[]>([]);
  const [formId, setFormId] = useState('');
  const [versions, setVersions] = useState<Version[]>([]);
  const [versionId, setVersionId] = useState('');
  const [links, setLinks] = useState<Link[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState('');
  const [title, setTitle] = useState('');
  const [opensAt, setOpensAt] = useState('');
  const [closesAt, setClosesAt] = useState('');
  const [maxSubmissions, setMaxSubmissions] = useState('');
  const [openLink, setOpenLink] = useState('');
  const [submissions, setSubmissions] = useState<{ total: number; items: Submission[] } | null>(null);

  useEffect(() => {
    void (async () => {
      const result = await call<Named[]>('/organizations');
      if (result.error) setError(result.error);
      if (result.data) { setOrganizations(result.data); if (result.data[0]) setOrganizationId(result.data[0].id); }
    })();
  }, []);

  useEffect(() => {
    setForms([]); setFormId(''); setVersions([]); setVersionId(''); setLinks([]);
    if (!organizationId) return;
    void (async () => {
      const result = await call<Named[]>(`/forms?organizationId=${organizationId}`);
      if (result.error) setError(result.error);
      if (result.data) setForms(result.data);
    })();
  }, [organizationId]);

  useEffect(() => {
    setVersions([]); setVersionId(''); setLinks([]);
    if (!formId) return;
    void (async () => {
      const result = await call<Version[]>(`/forms/${formId}/versions`);
      if (result.error) setError(result.error);
      if (result.data) {
        const published = result.data.filter(item => String(item.status ?? '').toUpperCase() === 'PUBLISHED');
        setVersions(published);
        if (published[0]) setVersionId(published[0].id);
      }
    })();
  }, [formId]);

  const loadLinks = useCallback(async () => {
    setLinks([]); setOpenLink(''); setSubmissions(null);
    if (!versionId) return;
    const result = await call<Link[]>(`/forms/versions/${versionId}/public-links`);
    if (result.error) setError(result.error);
    if (result.data) setLinks(result.data);
  }, [versionId]);

  useEffect(() => { void loadLinks(); }, [loadLinks]);

  async function create(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError(''); setNotice(''); setCreated('');
    const body: Record<string, unknown> = {};
    if (title.trim()) body.title = title.trim();
    if (opensAt) body.opensAt = new Date(opensAt).toISOString();
    if (closesAt) body.closesAt = new Date(closesAt).toISOString();
    if (maxSubmissions) body.maxSubmissions = Number(maxSubmissions);
    const result = await call<{ token: string; path: string }>(`/forms/versions/${versionId}/public-links`, { method: 'POST', body: JSON.stringify(body) });
    if (result.error) setError(result.error);
    else if (result.data) {
      setCreated(`${window.location.origin}${result.data.path}`);
      setTitle(''); setOpensAt(''); setClosesAt(''); setMaxSubmissions('');
      await loadLinks();
    }
    setBusy(false);
  }

  async function revoke(link: Link) {
    if (!window.confirm('این لینک عمومی لغو شود؟ پس از لغو، دیگر پاسخی نمی‌پذیرد و بازگردانی ندارد.')) return;
    setBusy(true); setError(''); setNotice('');
    const result = await call(`/forms/versions/${versionId}/public-links/${link.id}`, { method: 'DELETE' });
    if (result.error) setError(result.error); else { setNotice('لینک لغو شد.'); await loadLinks(); }
    setBusy(false);
  }

  async function showSubmissions(link: Link) {
    if (openLink === link.id) { setOpenLink(''); setSubmissions(null); return; }
    const result = await call<{ total: number; items: Submission[] }>(`/forms/versions/${versionId}/public-links/${link.id}/submissions?limit=50`);
    if (result.error) setError(result.error); else if (result.data) { setOpenLink(link.id); setSubmissions(result.data); }
  }

  async function copy(text: string) {
    try { await navigator.clipboard.writeText(text); setNotice('آدرس کپی شد.'); } catch { setNotice('کپی خودکار ممکن نشد؛ آدرس را دستی کپی کنید.'); }
  }

  const section = { display: 'grid', gap: 12, padding: '18px 0', borderTop: '1px solid #eaecf0' } as const;
  const row = { display: 'grid', gap: 8, border: '1px solid #eaecf0', borderRadius: 10, padding: 12 } as const;

  return (
    <AuthCard title="لینک‌های عمومی فرم" subtitle="فرم منتشرشده را برای افراد بدون حساب کاربری باز کنید؛ با بازه زمانی و سقف پاسخ" wide>
      {error && <Message kind="error">{error}</Message>}
      {notice && <Message kind="success">{notice}</Message>}

      <div style={{ display: 'grid', gap: 12 }}>
        <label>سازمان
          <select value={organizationId} onChange={e => setOrganizationId(e.target.value)} style={fieldStyle}>
            {!organizations.length && <option value="">سازمانی ثبت نشده</option>}
            {organizations.map(item => <option key={item.id} value={item.id}>{label(item)}</option>)}
          </select>
        </label>
        <label>فرم
          <select value={formId} onChange={e => setFormId(e.target.value)} style={fieldStyle}>
            <option value="">— انتخاب کنید —</option>
            {forms.map(item => <option key={item.id} value={item.id}>{label(item)}</option>)}
          </select>
        </label>
        <label>نسخه منتشرشده
          <select value={versionId} onChange={e => setVersionId(e.target.value)} style={fieldStyle}>
            {!versions.length && <option value="">نسخه منتشرشده‌ای نیست</option>}
            {versions.map(item => <option key={item.id} value={item.id}>نسخه {item.version ?? item.versionNumber ?? item.id.slice(0, 8)}</option>)}
          </select>
        </label>
      </div>

      {versionId && (
        <>
          <form onSubmit={create} style={section}>
            <h2 style={{ margin: 0, fontSize: 17 }}>ساخت لینک جدید</h2>
            <label>عنوان نمایشی (اختیاری)<input value={title} onChange={e => setTitle(e.target.value)} maxLength={160} style={fieldStyle} /></label>
            <label>شروع پاسخ‌دهی (اختیاری)<input type="datetime-local" value={opensAt} onChange={e => setOpensAt(e.target.value)} style={fieldStyle} dir="ltr" /></label>
            <label>پایان پاسخ‌دهی (اختیاری)<input type="datetime-local" value={closesAt} onChange={e => setClosesAt(e.target.value)} style={fieldStyle} dir="ltr" /></label>
            <label>حداکثر تعداد پاسخ (اختیاری)<input type="number" min={1} max={100000} value={maxSubmissions} onChange={e => setMaxSubmissions(e.target.value)} style={fieldStyle} dir="ltr" /></label>
            <div><button type="submit" disabled={busy} style={primaryButtonStyle}>ساخت لینک</button></div>
            {created && (
              <Message kind="success">
                آدرس عمومی فرم (فقط همین یک بار نمایش داده می‌شود):
                <br /><span dir="ltr" style={{ wordBreak: 'break-all' }}>{created}</span>
                <br /><button type="button" style={{ ...buttonStyle, marginTop: 8 }} onClick={() => void copy(created)}>کپی آدرس</button>
              </Message>
            )}
          </form>

          <div style={section}>
            <h2 style={{ margin: 0, fontSize: 17 }}>لینک‌های این نسخه ({links.length})</h2>
            {!links.length && <p style={{ margin: 0, color: '#667085' }}>لینکی ساخته نشده است.</p>}
            {links.map(link => (
              <div key={link.id} style={row}>
                <div>
                  <strong>{link.title ?? 'بدون عنوان'}</strong> · {STATES[link.state] ?? link.state}
                  <div style={{ color: '#667085' }}>
                    پاسخ‌ها: {link.submissionCount}{link.maxSubmissions ? ` از ${link.maxSubmissions}` : ''} · شروع: {when(link.opensAt)} · پایان: {when(link.closesAt)}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button type="button" style={buttonStyle} onClick={() => void showSubmissions(link)}>{openLink === link.id ? 'بستن پاسخ‌ها' : 'مشاهده پاسخ‌ها'}</button>
                  {link.state !== 'REVOKED' && <button type="button" disabled={busy} style={dangerButtonStyle} onClick={() => void revoke(link)}>لغو لینک</button>}
                </div>
                {openLink === link.id && submissions && (
                  <div style={{ display: 'grid', gap: 8 }}>
                    <small style={{ color: '#667085' }}>{submissions.total} پاسخ (۵۰ مورد آخر)</small>
                    {!submissions.items.length && <p style={{ margin: 0, color: '#667085' }}>پاسخی ثبت نشده است.</p>}
                    {submissions.items.map(item => (
                      <div key={item.id} style={{ border: '1px solid #eaecf0', borderRadius: 8, padding: 10 }}>
                        <small style={{ color: '#667085' }}>{when(item.submittedAt)}</small>
                        <dl style={{ margin: '6px 0 0', display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '2px 10px' }}>
                          {Object.entries(item.data).map(([key, value]) => (
                            <div key={key} style={{ display: 'contents' }}><dt style={{ color: '#667085' }}>{key}</dt><dd style={{ margin: 0 }}>{Array.isArray(value) ? value.join('، ') : String(value)}</dd></div>
                          ))}
                        </dl>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </AuthCard>
  );
}
