'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { AuthCard, Message, fieldStyle, primaryButtonStyle } from '../../components/auth-card';
import { API, apiError, clearSession, getAccessToken } from '../../lib/auth';

const TOKEN_KEY = 'fsb.inviteToken';

export default function InvitePage() {
  const [token, setToken] = useState('');
  const [signedIn, setSignedIn] = useState(false);
  const [done, setDone] = useState<'' | 'accepted' | 'registered'>('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [username, setUsername] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');

  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get('token');
    try {
      if (fromUrl) window.sessionStorage.setItem(TOKEN_KEY, fromUrl);
      setToken(fromUrl ?? window.sessionStorage.getItem(TOKEN_KEY) ?? '');
    } catch {
      setToken(fromUrl ?? '');
    }
    // The one-time token must not stay in the address bar or browser history.
    if (window.location.search) window.history.replaceState(null, '', window.location.pathname);
    setSignedIn(Boolean(getAccessToken()));
  }, []);

  function finish(kind: 'accepted' | 'registered') {
    try { window.sessionStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ }
    clearSession();
    setDone(kind);
  }

  async function accept() {
    setBusy(true); setError('');
    try {
      const response = await window.fetch(API + '/tenant/invitations/accept', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + getAccessToken() },
        body: JSON.stringify({ token }),
      });
      if (!response.ok) setError(await apiError(response, 'پذیرش دعوت‌نامه ناموفق بود.'));
      else finish('accepted');
    } catch {
      setError('ارتباط با سرور برقرار نشد.');
    } finally {
      setBusy(false);
    }
  }

  async function register(event: FormEvent) {
    event.preventDefault();
    setError('');
    if (password.length < 10) return setError('رمز عبور باید حداقل ۱۰ نویسه باشد.');
    if (new TextEncoder().encode(password).length > 72) return setError('رمز عبور حداکثر ۷۲ بایت می‌تواند باشد (حدود ۳۶ حرف فارسی).');
    if (password !== confirm) return setError('تکرار رمز عبور یکسان نیست.');
    setBusy(true);
    try {
      const response = await window.fetch(API + '/tenant/invitations/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, firstName: firstName.trim(), lastName: lastName.trim(), username: username.trim(), password, ...(phone.trim() ? { phone: phone.trim() } : {}) }),
      });
      if (!response.ok) setError(await apiError(response, 'ثبت‌نام ناموفق بود.'));
      else finish('registered');
    } catch {
      setError('ارتباط با سرور برقرار نشد.');
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <AuthCard title={done === 'accepted' ? 'عضویت تأیید شد' : 'حساب شما ساخته شد'}>
        <Message kind="success">{done === 'accepted' ? 'به حساب مشتری اضافه شدید. برای دیدن آن دوباره وارد شوید.' : 'حساب شما آماده است. اکنون با نام کاربری و رمز خود وارد شوید.'}</Message>
        <a href="/login" style={{ color: '#1d4ed8' }}>ورود</a>
      </AuthCard>
    );
  }

  if (!token) {
    return (
      <AuthCard title="دعوت‌نامه">
        <Message kind="error">لینک دعوت‌نامه ناقص یا قدیمی است. از مدیر حساب بخواهید دعوت‌نامه را دوباره بفرستد.</Message>
        <a href="/login" style={{ color: '#1d4ed8' }}>ورود</a>
      </AuthCard>
    );
  }

  return (
    <AuthCard title="دعوت به F-S" subtitle="شما به یک حساب مشتری دعوت شده‌اید.">
      {signedIn && (
        <div style={{ display: 'grid', gap: 10, marginBottom: 18 }}>
          <p style={{ margin: 0 }}>با حساب فعلی خود عضو شوید (ایمیل حساب باید همان ایمیل دعوت‌نامه باشد).</p>
          <button type="button" disabled={busy} style={primaryButtonStyle} onClick={() => void accept()}>پذیرش دعوت‌نامه</button>
        </div>
      )}
      {error && <Message kind="error">{error}</Message>}
      <form onSubmit={register} style={{ display: 'grid', gap: 12, borderTop: signedIn ? '1px solid #eaecf0' : 'none', paddingTop: signedIn ? 14 : 0 }}>
        <strong>{signedIn ? 'یا یک حساب جدید بسازید' : 'ساخت حساب جدید'}</strong>
        <label>نام<input value={firstName} onChange={e => setFirstName(e.target.value)} required maxLength={120} style={fieldStyle} /></label>
        <label>نام خانوادگی<input value={lastName} onChange={e => setLastName(e.target.value)} required maxLength={120} style={fieldStyle} /></label>
        <label>نام کاربری (حروف انگلیسی، عدد، نقطه، خط تیره)<input value={username} onChange={e => setUsername(e.target.value)} required minLength={3} maxLength={80} pattern="[a-zA-Z0-9._-]+" autoComplete="username" style={fieldStyle} dir="ltr" /></label>
        <label>تلفن (اختیاری)<input value={phone} onChange={e => setPhone(e.target.value)} minLength={7} maxLength={40} style={fieldStyle} dir="ltr" /></label>
        <label>رمز عبور<input type="password" value={password} onChange={e => setPassword(e.target.value)} required autoComplete="new-password" style={fieldStyle} dir="ltr" /></label>
        <label>تکرار رمز عبور<input type="password" value={confirm} onChange={e => setConfirm(e.target.value)} required autoComplete="new-password" style={fieldStyle} dir="ltr" /></label>
        <small style={{ color: '#667085' }}>حداقل ۱۰ نویسه؛ ترکیب حروف کوچک و بزرگ، عدد و نماد، یا یک عبارت ۱۶ نویسه‌ای به بالا. رمز نباید شامل نام کاربری یا بخشی از ایمیل باشد.</small>
        <button type="submit" disabled={busy} style={primaryButtonStyle}>{busy ? 'در حال ثبت…' : 'ساخت حساب'}</button>
        {!signedIn && <a href="/login?next=%2Finvite" style={{ color: '#1d4ed8' }}>قبلاً حساب دارم؛ وارد می‌شوم</a>}
      </form>
    </AuthCard>
  );
}
