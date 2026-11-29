'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AuthCard, Message, buttonStyle, dangerButtonStyle, fieldStyle, primaryButtonStyle } from '../../components/auth-card';
import { apiError, authedFetch } from '../../lib/auth';

type Member = { id: string; userId: string; isTenantAdmin: boolean; createdAt?: string; user?: { firstName: string; lastName: string; username: string; email: string } };
type Invitation = { id: string; email: string; isTenantAdmin: boolean; expiresAt: string; acceptedAt: string | null; revokedAt: string | null; createdAt: string };
type Named = { id: string; name?: string; title?: string };
type RoleOption = { id: string; code: string; name: string; description: string | null; permissions: string[] };
type Assignment = { id: string; userId: string; roleId: string; roleCode: string; roleName: string; firstName: string; lastName: string; username: string };
type UserPosition = { id: string; isPrimary: boolean; position?: { name?: string; title?: string; unit?: { name?: string } } };

const label = (item: Named) => item.name ?? item.title ?? item.id;
const when = (value: string | null | undefined) => (value ? new Date(value).toLocaleDateString('fa-IR') : '—');
const fullName = (member: Member) => (member.user ? `${member.user.firstName} ${member.user.lastName}`.trim() : member.userId);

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

function invitationStatus(item: Invitation): string {
  if (item.acceptedAt) return 'پذیرفته‌شده';
  if (item.revokedAt) return 'لغوشده';
  if (new Date(item.expiresAt).getTime() <= Date.now()) return 'منقضی';
  return 'در انتظار';
}

export default function UsersPage() {
  const [me, setMe] = useState('');
  const [members, setMembers] = useState<Member[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteAdmin, setInviteAdmin] = useState(false);

  const [organizations, setOrganizations] = useState<Named[]>([]);
  const [organizationId, setOrganizationId] = useState('');
  const [memberId, setMemberId] = useState('');
  const [roles, setRoles] = useState<RoleOption[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [roleId, setRoleId] = useState('');
  const [units, setUnits] = useState<Named[]>([]);
  const [unitId, setUnitId] = useState('');
  const [positions, setPositions] = useState<Named[]>([]);
  const [positionId, setPositionId] = useState('');
  const [isPrimary, setIsPrimary] = useState(false);
  const [memberPositions, setMemberPositions] = useState<UserPosition[]>([]);

  const fail = (message?: string) => { if (message) setError(message); return Boolean(message); };

  const loadPeople = useCallback(async () => {
    const [membersResult, invitationsResult, profile] = await Promise.all([
      call<Member[]>('/tenant/members'),
      call<Invitation[]>('/tenant/invitations'),
      call<{ id: string }>('/auth/me'),
    ]);
    if (membersResult.data) setMembers(membersResult.data);
    if (invitationsResult.data) setInvitations(invitationsResult.data);
    if (profile.data) setMe(profile.data.id);
    if (membersResult.error) setError(membersResult.error);
  }, []);

  useEffect(() => {
    void loadPeople();
    void (async () => {
      const result = await call<Named[]>('/organizations');
      if (result.data) { setOrganizations(result.data); if (result.data[0]) setOrganizationId(result.data[0].id); }
    })();
  }, [loadPeople]);

  const loadOrganization = useCallback(async (id: string) => {
    setRoles([]); setAssignments([]); setUnits([]); setUnitId(''); setPositions([]); setPositionId(''); setRoleId('');
    if (!id) return;
    const [rolesResult, assignmentsResult, unitsResult] = await Promise.all([
      call<RoleOption[]>(`/roles/assignable?organizationId=${id}`),
      call<Assignment[]>(`/organizations/${id}/user-roles`),
      call<Named[]>(`/organizations/${id}/units`),
    ]);
    if (rolesResult.data) setRoles(rolesResult.data);
    if (assignmentsResult.data) setAssignments(assignmentsResult.data);
    if (unitsResult.data) setUnits(unitsResult.data);
    fail(rolesResult.error ?? assignmentsResult.error);
  }, []);

  useEffect(() => { void loadOrganization(organizationId); }, [organizationId, loadOrganization]);

  useEffect(() => {
    setPositions([]); setPositionId('');
    if (!unitId) return;
    void (async () => {
      const result = await call<Named[]>(`/organizations/units/${unitId}/positions`);
      if (result.data) setPositions(result.data);
    })();
  }, [unitId]);

  useEffect(() => {
    setMemberPositions([]);
    if (!memberId) return;
    void (async () => {
      const result = await call<UserPosition[]>(`/users/${memberId}/positions`);
      if (result.data) setMemberPositions(result.data);
    })();
  }, [memberId]);

  async function run(action: () => Promise<{ error?: string }>, success: string, after?: () => Promise<void>) {
    setBusy(true); setError(''); setNotice('');
    const result = await action();
    if (result.error) setError(result.error);
    else { setNotice(success); await loadPeople(); if (after) await after(); }
    setBusy(false);
  }

  const json = (body: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(body) });

  function invite(event: FormEvent) {
    event.preventDefault();
    void run(() => call('/tenant/invitations', json({ email: inviteEmail.trim(), isTenantAdmin: inviteAdmin })), 'دعوت‌نامه ثبت شد و ایمیل آن در صف ارسال قرار گرفت.')
      .then(() => setInviteEmail(''));
  }

  function toggleAdmin(member: Member) {
    const next = !member.isTenantAdmin;
    if (!window.confirm(next ? `«${fullName(member)}» مدیر مشتری شود؟` : `دسترسی مدیر مشتری «${fullName(member)}» گرفته شود؟`)) return;
    void run(() => call(`/tenant/members/${member.userId}/admin`, { method: 'PATCH', body: JSON.stringify({ isTenantAdmin: next }) }), 'وضعیت مدیر به‌روز شد.');
  }

  function removeMember(member: Member) {
    if (!window.confirm(`«${fullName(member)}» از این حساب مشتری حذف شود؟ نقش‌ها و سمت‌های او دست‌نخورده می‌مانند ولی دیگر وارد این حساب نمی‌شود.`)) return;
    void run(() => call(`/tenant/members/${member.userId}`, { method: 'DELETE' }), 'عضو حذف شد.');
  }

  function revokeInvitation(item: Invitation) {
    void run(() => call(`/tenant/invitations/${item.id}`, { method: 'DELETE' }), 'دعوت‌نامه لغو شد.');
  }

  function grantRole(event: FormEvent) {
    event.preventDefault();
    void run(() => call('/user-roles', json({ userId: memberId, roleId, organizationId })), 'نقش تخصیص داده شد.', () => loadOrganization(organizationId));
  }

  function revokeRole(item: Assignment) {
    if (!window.confirm(`نقش «${item.roleName}» از «${item.firstName} ${item.lastName}» گرفته شود؟`)) return;
    void run(() => call(`/user-roles/${item.id}?organizationId=${organizationId}`, { method: 'DELETE' }), 'نقش لغو شد.', () => loadOrganization(organizationId));
  }

  function assignPosition(event: FormEvent) {
    event.preventDefault();
    void run(() => call('/user-positions', json({ userId: memberId, positionId, isPrimary })), 'سمت تخصیص داده شد.', async () => {
      const result = await call<UserPosition[]>(`/users/${memberId}/positions`);
      if (result.data) setMemberPositions(result.data);
    });
  }

  const section = { display: 'grid', gap: 12, padding: '18px 0', borderTop: '1px solid #eaecf0' } as const;
  const row = { display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'center', border: '1px solid #eaecf0', borderRadius: 10, padding: 12 } as const;
  const selectedMember = members.find(item => item.userId === memberId);
  const memberAssignments = assignments.filter(item => item.userId === memberId);

  return (
    <AuthCard title="کاربران و دسترسی" subtitle="اعضای حساب مشتری، دعوت‌نامه‌ها، نقش‌ها و سمت‌های سازمانی" wide>
      {error && <Message kind="error">{error}</Message>}
      {notice && <Message kind="success">{notice}</Message>}

      <div style={section}>
        <h2 style={{ margin: 0, fontSize: 17 }}>اعضا ({members.length})</h2>
        {!members.length && <p style={{ margin: 0, color: '#667085' }}>عضوی دیده نشد.</p>}
        {members.map(member => (
          <div key={member.id} style={row}>
            <div>
              <strong>{fullName(member)}</strong> {member.isTenantAdmin && <span style={{ color: '#1d4ed8' }}>· مدیر مشتری</span>}
              <div dir="ltr" style={{ color: '#667085', textAlign: 'right' }}>{member.user?.username} · {member.user?.email}</div>
            </div>
            {member.userId !== me ? (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" disabled={busy} style={buttonStyle} onClick={() => toggleAdmin(member)}>{member.isTenantAdmin ? 'گرفتن دسترسی مدیر' : 'مدیر کردن'}</button>
                <button type="button" disabled={busy} style={dangerButtonStyle} onClick={() => removeMember(member)}>حذف از حساب</button>
              </div>
            ) : <small style={{ color: '#667085' }}>حساب شما</small>}
          </div>
        ))}
      </div>

      <form onSubmit={invite} style={section}>
        <h2 style={{ margin: 0, fontSize: 17 }}>دعوت عضو جدید</h2>
        <label>ایمیل<input type="email" value={inviteEmail} onChange={e => setInviteEmail(e.target.value)} required maxLength={190} style={fieldStyle} dir="ltr" /></label>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}><input type="checkbox" checked={inviteAdmin} onChange={e => setInviteAdmin(e.target.checked)} /> مدیر مشتری باشد</label>
        <div><button type="submit" disabled={busy} style={primaryButtonStyle}>ارسال دعوت‌نامه</button></div>
        {invitations.slice(0, 10).map(item => (
          <div key={item.id} style={row}>
            <div><span dir="ltr">{item.email}</span> · {invitationStatus(item)}{item.isTenantAdmin ? ' · مدیر' : ''}<div style={{ color: '#667085' }}>انقضا: {when(item.expiresAt)}</div></div>
            {invitationStatus(item) === 'در انتظار' && <button type="button" disabled={busy} style={dangerButtonStyle} onClick={() => revokeInvitation(item)}>لغو</button>}
          </div>
        ))}
      </form>

      <div style={section}>
        <h2 style={{ margin: 0, fontSize: 17 }}>نقش و سمت در سازمان</h2>
        <label>سازمان
          <select value={organizationId} onChange={e => setOrganizationId(e.target.value)} style={fieldStyle}>
            {!organizations.length && <option value="">سازمانی ثبت نشده</option>}
            {organizations.map(item => <option key={item.id} value={item.id}>{label(item)}</option>)}
          </select>
        </label>
        <label>عضو
          <select value={memberId} onChange={e => setMemberId(e.target.value)} style={fieldStyle}>
            <option value="">— انتخاب کنید —</option>
            {members.map(item => <option key={item.userId} value={item.userId}>{fullName(item)}</option>)}
          </select>
        </label>

        {selectedMember && organizationId && (
          <>
            <h3 style={{ margin: '8px 0 0', fontSize: 15 }}>نقش‌های «{fullName(selectedMember)}» در این سازمان</h3>
            {!memberAssignments.length && <p style={{ margin: 0, color: '#667085' }}>نقشی ندارد.</p>}
            {memberAssignments.map(item => (
              <div key={item.id} style={row}><span>{item.roleName}</span><button type="button" disabled={busy} style={dangerButtonStyle} onClick={() => revokeRole(item)}>لغو نقش</button></div>
            ))}
            <form onSubmit={grantRole} style={{ display: 'grid', gap: 8 }}>
              <label>نقش جدید
                <select value={roleId} onChange={e => setRoleId(e.target.value)} required style={fieldStyle}>
                  <option value="">— انتخاب کنید —</option>
                  {roles.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select>
              </label>
              {roleId && <small style={{ color: '#667085' }}>مجوزها: <span dir="ltr">{roles.find(item => item.id === roleId)?.permissions.join('، ') || '—'}</span></small>}
              <div><button type="submit" disabled={busy || !roleId} style={primaryButtonStyle}>تخصیص نقش</button></div>
            </form>

            <h3 style={{ margin: '8px 0 0', fontSize: 15 }}>سمت‌های فعلی</h3>
            {!memberPositions.length && <p style={{ margin: 0, color: '#667085' }}>سمتی ندارد.</p>}
            {memberPositions.map(item => (
              <div key={item.id} style={row}><span>{item.position ? label({ id: item.id, ...item.position }) : item.id}{item.position?.unit?.name ? ` · ${item.position.unit.name}` : ''}</span>{item.isPrimary && <small>اصلی</small>}</div>
            ))}
            <form onSubmit={assignPosition} style={{ display: 'grid', gap: 8 }}>
              <label>واحد
                <select value={unitId} onChange={e => setUnitId(e.target.value)} style={fieldStyle}>
                  <option value="">— انتخاب کنید —</option>
                  {units.map(item => <option key={item.id} value={item.id}>{label(item)}</option>)}
                </select>
              </label>
              <label>سمت
                <select value={positionId} onChange={e => setPositionId(e.target.value)} required style={fieldStyle}>
                  <option value="">— انتخاب کنید —</option>
                  {positions.map(item => <option key={item.id} value={item.id}>{label(item)}</option>)}
                </select>
              </label>
              <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}><input type="checkbox" checked={isPrimary} onChange={e => setIsPrimary(e.target.checked)} /> سمت اصلی باشد</label>
              <div><button type="submit" disabled={busy || !positionId} style={primaryButtonStyle}>تخصیص سمت</button></div>
            </form>
          </>
        )}
      </div>
    </AuthCard>
  );
}
