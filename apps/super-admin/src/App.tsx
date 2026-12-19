import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { Bell, Send, Shield, Sliders, History, LogOut, RefreshCw } from 'lucide-react';

const API_BASE = import.meta.env.DEV
  ? '/api'
  : import.meta.env.VITE_API_URL || 'https://server.bhojantech.lfvs.in/api';
const api = axios.create({ baseURL: `${API_BASE.replace(/\/+$/, '')}/super-admin` });

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('super_admin_token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

interface Overview {
  totalRestaurants: number;
  activeDevices: number;
  totalSentLogs: number;
  enabledRules: number;
}

interface Restaurant {
  _id: string;
  name: string;
  email?: string;
}

interface PushRule {
  key: string;
  name: string;
  description: string;
  channelId: string;
  enabled: boolean;
  defaultTitle: string;
  defaultBody: string;
}

interface PushLog {
  _id: string;
  title: string;
  body: string;
  targetType: string;
  targetValue?: string;
  sentCount: number;
  failureCount: number;
  status: string;
  errorMessage?: string;
  createdAt: string;
}

export default function App() {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem('super_admin_token'));
  const [email, setEmail] = useState('superadmin@restaurantsos.lfvs.in');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState('');

  const [tab, setTab] = useState<'send' | 'rules' | 'logs'>('send');
  const [overview, setOverview] = useState<Overview | null>(null);
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [rules, setRules] = useState<PushRule[]>([]);
  const [logs, setLogs] = useState<PushLog[]>([]);
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // Custom push form
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [channelId, setChannelId] = useState('general');
  const [targetType, setTargetType] = useState<'all' | 'restaurant' | 'role' | 'topic' | 'user'>('all');
  const [targetValue, setTargetValue] = useState('');
  const [sending, setSending] = useState(false);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  };

  const loadAll = async () => {
    setLoading(true);
    try {
      const [ov, rest, rl, lg] = await Promise.all([
        api.get('/overview'),
        api.get('/restaurants'),
        api.get('/push/rules'),
        api.get('/push/logs'),
      ]);
      setOverview(ov.data);
      setRestaurants(rest.data.restaurants || []);
      setRules(rl.data.rules || []);
      setLogs(lg.data.logs || []);
    } catch (err: any) {
      if (err?.response?.status === 401) {
        localStorage.removeItem('super_admin_token');
        setToken(null);
      } else {
        showToast(err?.response?.data?.error || err?.message || 'Failed to load dashboard data');
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (token) loadAll();
  }, [token]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    try {
      const res = await api.post('/auth/login', { email, password });
      localStorage.setItem('super_admin_token', res.data.token);
      setToken(res.data.token);
    } catch (err: any) {
      setAuthError(err?.response?.data?.error || 'Login failed');
    }
  };

  const handleLogout = () => {
    localStorage.removeItem('super_admin_token');
    setToken(null);
  };

  const handleSendPush = async (e: React.FormEvent) => {
    e.preventDefault();
    setSending(true);
    try {
      const res = await api.post('/push/send', {
        title,
        body,
        imageUrl: imageUrl || undefined,
        channelId,
        targetType,
        targetValue: targetType === 'all' ? undefined : targetValue,
      });
      const log: PushLog = res.data.log;
      showToast(`Push ${log.status}: ${log.sentCount} sent, ${log.failureCount} failed`);
      setTitle('');
      setBody('');
      setImageUrl('');
      loadAll();
    } catch (err: any) {
      showToast(err?.response?.data?.error || 'Failed to send push notification');
    } finally {
      setSending(false);
    }
  };

  const toggleRule = async (rule: PushRule) => {
    try {
      await api.patch(`/push/rules/${rule.key}`, { enabled: !rule.enabled });
      setRules((prev) =>
        prev.map((r) => (r.key === rule.key ? { ...r, enabled: !r.enabled } : r))
      );
      showToast(`${rule.name} ${!rule.enabled ? 'enabled' : 'disabled'}`);
    } catch {
      showToast('Failed to update rule');
    }
  };

  if (!token) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
        <form
          onSubmit={handleLogin}
          style={{
            width: '100%',
            maxWidth: 400,
            background: '#fff',
            border: '1px solid #e2e8f0',
            borderRadius: 16,
            padding: 32,
            boxShadow: '0 10px 30px rgba(15,23,42,0.06)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
            <Shield size={24} color="#ea580c" />
            <h1 style={{ margin: 0, fontSize: 22, color: '#0f172a' }}>Super Admin Portal</h1>
          </div>
          <p style={{ margin: '0 0 24px', fontSize: 14, color: '#64748b' }}>
            Sign in to manage Restaurant OS push notifications.
          </p>
          {authError && (
            <div style={{ background: '#fef2f2', color: '#b91c1c', padding: 10, borderRadius: 8, fontSize: 13, marginBottom: 16 }}>
              {authError}
            </div>
          )}
          <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 6 }}>Email</label>
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            style={{ width: '100%', padding: '10px 12px', borderRadius: 8, border: '1px solid #cbd5e1', marginBottom: 16, boxSizing: 'border-box' }}
          />
          <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 6 }}>Password</label>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            style={{ width: '100%', padding: '10px 12px', borderRadius: 8, border: '1px solid #cbd5e1', marginBottom: 20, boxSizing: 'border-box' }}
          />
          <button
            type="submit"
            style={{
              width: '100%',
              padding: '11px 16px',
              background: '#ea580c',
              color: '#fff',
              border: 'none',
              borderRadius: 8,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            Sign In
          </button>
        </form>
      </div>
    );
  }

  return (
    <div style={{ minHeight: '100vh', background: '#f8fafc', color: '#0f172a' }}>
      <header style={{ background: '#fff', borderBottom: '1px solid #e2e8f0', padding: '14px 32px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Bell size={22} color="#ea580c" />
          <strong style={{ fontSize: 18 }}>Restaurant OS • Super Admin</strong>
        </div>
        <div style={{ display: 'flex', gap: 10 }}>
          <button onClick={loadAll} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 12px', borderRadius: 8, border: '1px solid #cbd5e1', background: '#fff', cursor: 'pointer' }}>
            <RefreshCw size={15} /> {loading ? 'Refreshing...' : 'Refresh'}
          </button>
          <button onClick={handleLogout} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 12px', borderRadius: 8, border: '1px solid #fecaca', background: '#fef2f2', color: '#b91c1c', cursor: 'pointer' }}>
            <LogOut size={15} /> Logout
          </button>
        </div>
      </header>

      {toast && (
        <div style={{ position: 'fixed', bottom: 24, right: 24, background: '#0f172a', color: '#fff', padding: '12px 18px', borderRadius: 10, fontSize: 14, fontWeight: 600, zIndex: 50 }}>
          {toast}
        </div>
      )}

      <main style={{ maxWidth: 1100, margin: '0 auto', padding: 32 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 16, marginBottom: 28 }}>
          {[
            { label: 'Restaurants', val: overview?.totalRestaurants ?? '—' },
            { label: 'Active FCM Devices', val: overview?.activeDevices ?? '—' },
            { label: 'Enabled Rules', val: overview?.enabledRules ?? '—' },
            { label: 'Notifications Sent', val: overview?.totalSentLogs ?? '—' },
          ].map((m) => (
            <div key={m.label} style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, padding: 18 }}>
              <div style={{ fontSize: 12, color: '#64748b', fontWeight: 600 }}>{m.label}</div>
              <div style={{ fontSize: 28, fontWeight: 800, marginTop: 4 }}>{m.val}</div>
            </div>
          ))}
        </div>

        <div style={{ display: 'flex', gap: 10, marginBottom: 20 }}>
          {[
            { id: 'send', label: 'Send Custom Push', icon: Send },
            { id: 'rules', label: 'Manage Notification Rules', icon: Sliders },
            { id: 'logs', label: 'Delivery Logs', icon: History },
          ].map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                onClick={() => setTab(t.id as any)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '10px 16px',
                  borderRadius: 10,
                  border: active ? '1px solid #ea580c' : '1px solid #e2e8f0',
                  background: active ? '#fff7ed' : '#fff',
                  color: active ? '#c2410c' : '#334155',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                <Icon size={16} /> {t.label}
              </button>
            );
          })}
        </div>

        {tab === 'send' && (
          <form onSubmit={handleSendPush} style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 14, padding: 24, display: 'grid', gap: 16 }}>
            <h2 style={{ margin: 0, fontSize: 18 }}>Compose Custom Push Notification</h2>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
              <div>
                <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 6 }}>Target Audience</label>
                <select value={targetType} onChange={(e) => { setTargetType(e.target.value as any); setTargetValue(''); }} style={{ width: '100%', padding: 10, borderRadius: 8, border: '1px solid #cbd5e1' }}>
                  <option value="all">All Registered Devices</option>
                  <option value="restaurant">Specific Restaurant</option>
                  <option value="role">Specific Role (owner / manager / waiter)</option>
                  <option value="topic">FCM Topic (e.g. all_users)</option>
                  <option value="user">Specific User ID</option>
                </select>
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 6 }}>Android Channel</label>
                <select value={channelId} onChange={(e) => setChannelId(e.target.value)} style={{ width: '100%', padding: 10, borderRadius: 8, border: '1px solid #cbd5e1' }}>
                  <option value="general">general (Announcements)</option>
                  <option value="orders">orders (Order Alerts)</option>
                  <option value="kitchen">kitchen (Kitchen Ready)</option>
                  <option value="loyalty">loyalty (Loyalty &amp; Wallet)</option>
                  <option value="inventory">inventory (Inventory Alerts)</option>
                </select>
              </div>
            </div>

            {targetType === 'restaurant' && (
              <div>
                <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 6 }}>Select Restaurant</label>
                <select value={targetValue} onChange={(e) => setTargetValue(e.target.value)} required style={{ width: '100%', padding: 10, borderRadius: 8, border: '1px solid #cbd5e1' }}>
                  <option value="">-- Choose Restaurant --</option>
                  {restaurants.map((r) => (
                    <option key={r._id} value={r._id}>{r.name}</option>
                  ))}
                </select>
              </div>
            )}

            {(targetType === 'role' || targetType === 'topic' || targetType === 'user') && (
              <div>
                <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
                  {targetType === 'role' ? 'Role Name' : targetType === 'topic' ? 'FCM Topic Name' : 'User ID'}
                </label>
                <input value={targetValue} onChange={(e) => setTargetValue(e.target.value)} required placeholder={targetType === 'topic' ? 'all_users' : ''} style={{ width: '100%', padding: 10, borderRadius: 8, border: '1px solid #cbd5e1', boxSizing: 'border-box' }} />
              </div>
            )}

            <div>
              <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 6 }}>Notification Title *</label>
              <input value={title} onChange={(e) => setTitle(e.target.value)} required placeholder="e.g. New Feature Available!" style={{ width: '100%', padding: 10, borderRadius: 8, border: '1px solid #cbd5e1', boxSizing: 'border-box' }} />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 6 }}>Notification Body *</label>
              <textarea value={body} onChange={(e) => setBody(e.target.value)} required rows={3} placeholder="Write your push notification message..." style={{ width: '100%', padding: 10, borderRadius: 8, border: '1px solid #cbd5e1', boxSizing: 'border-box' }} />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 6 }}>Image URL (optional)</label>
              <input value={imageUrl} onChange={(e) => setImageUrl(e.target.value)} placeholder="https://..." style={{ width: '100%', padding: 10, borderRadius: 8, border: '1px solid #cbd5e1', boxSizing: 'border-box' }} />
            </div>

            <button type="submit" disabled={sending} style={{ justifySelf: 'start', padding: '11px 22px', background: '#ea580c', color: '#fff', border: 'none', borderRadius: 10, fontWeight: 700, cursor: 'pointer' }}>
              {sending ? 'Sending...' : 'Send Push Notification'}
            </button>
          </form>
        )}

        {tab === 'rules' && (
          <div style={{ display: 'grid', gap: 12 }}>
            {rules.map((rule) => (
              <div key={rule.key} style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, padding: 18, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 15 }}>{rule.name} <code style={{ fontSize: 12, color: '#64748b' }}>({rule.key})</code></div>
                  <div style={{ fontSize: 13, color: '#64748b', marginTop: 4 }}>{rule.description}</div>
                </div>
                <button
                  onClick={() => toggleRule(rule)}
                  style={{
                    padding: '8px 16px',
                    borderRadius: 999,
                    border: 'none',
                    fontWeight: 700,
                    cursor: 'pointer',
                    background: rule.enabled ? '#dcfce7' : '#f1f5f9',
                    color: rule.enabled ? '#15803d' : '#64748b',
                  }}
                >
                  {rule.enabled ? 'Enabled' : 'Disabled'}
                </button>
              </div>
            ))}
          </div>
        )}

        {tab === 'logs' && (
          <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 14, overflow: 'hidden' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ background: '#f8fafc', textAlign: 'left', borderBottom: '1px solid #e2e8f0' }}>
                  <th style={{ padding: 12 }}>Title</th>
                  <th style={{ padding: 12 }}>Target</th>
                  <th style={{ padding: 12 }}>Sent / Failed</th>
                  <th style={{ padding: 12 }}>Status</th>
                  <th style={{ padding: 12 }}>Time</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((l) => (
                  <tr key={l._id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                    <td style={{ padding: 12 }}>
                      <strong>{l.title}</strong>
                      <div style={{ color: '#64748b', fontSize: 12 }}>{l.body}</div>
                    </td>
                    <td style={{ padding: 12 }}>{l.targetType}{l.targetValue ? `: ${l.targetValue}` : ''}</td>
                    <td style={{ padding: 12 }}>{l.sentCount} / {l.failureCount}</td>
                    <td style={{ padding: 12 }}>{l.status}</td>
                    <td style={{ padding: 12 }}>{new Date(l.createdAt).toLocaleString()}</td>
                  </tr>
                ))}
                {logs.length === 0 && (
                  <tr>
                    <td colSpan={5} style={{ padding: 24, textAlign: 'center', color: '#64748b' }}>No push notifications sent yet.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </main>
    </div>
  );
}
