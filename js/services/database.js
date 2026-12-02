import { CONFIG } from '../config/config.js';
import { getSupabaseClient } from './supabase.js';
import { formatDateTime, formatUid } from '../utils/formatter.js';

function notConfiguredResult(fallbackData) {
  return {
    data: fallbackData,
    error: null,
    configured: false,
  };
}

export async function getAccessLogs(limit = 100) {
  const client = getSupabaseClient();
  if (!client) return notConfiguredResult([]);

  const { data, error } = await client
    .from(CONFIG.TABLES.LOGS)
    .select('id, card_id, uid, device_id, method, result, reason, created_at, authorized_cards(owner_name)')
    .order('created_at', { ascending: false })
    .limit(limit);

  return { data: data || [], error, configured: true };
}

export async function deleteAccessLogById(id) {
  const client = getSupabaseClient();
  if (!client) {
    return {
      error: new Error('Supabase belum dikonfigurasi di js/config/config.js'),
    };
  }

  const { error } = await client
    .from(CONFIG.TABLES.LOGS)
    .delete()
    .eq('id', id);

  return { error };
}

export async function deleteAllAccessLogs() {
  const client = getSupabaseClient();
  if (!client) {
    return {
      error: new Error('Supabase belum dikonfigurasi di js/config/config.js'),
    };
  }

  const { error } = await client
    .from(CONFIG.TABLES.LOGS)
    .delete()
    .gte('id', 0);

  return { error };
}

function escapeCsvCell(value) {
  const str = String(value ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportAccessLogsToCsv(logs = [], filenamePrefix = 'riwayat-akses') {
  if (!Array.isArray(logs) || !logs.length) {
    return { ok: false, error: new Error('Tidak ada data riwayat untuk diekspor.') };
  }

  const headers = ['Waktu', 'UID Kartu', 'Pemilik', 'Perangkat', 'Metode', 'Hasil', 'Alasan'];
  const rows = logs.map((log) => [
    formatDateTime(log.created_at),
    formatUid(log.uid),
    log.authorized_cards?.owner_name || '-',
    log.device_id || '-',
    log.method || '-',
    log.result || '-',
    log.reason || '-',
  ]);

  const csvLines = [headers, ...rows].map((row) => row.map(escapeCsvCell).join(','));
  const csvContent = `\uFEFF${csvLines.join('\r\n')}`;

  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const filename = `${filenamePrefix}-${stamp}.csv`;

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);

  return { ok: true, count: logs.length, filename };
}

export async function getCards() {
  const client = getSupabaseClient();
  if (!client) return notConfiguredResult([]);

  const { data, error } = await client
    .from(CONFIG.TABLES.CARDS)
    .select('id, uid, owner_name, is_active, created_at')
    .order('created_at', { ascending: false });

  return { data: data || [], error, configured: true };
}

export async function addCard({ uid, owner_name, is_active = true }) {
  const client = getSupabaseClient();
  if (!client) {
    return {
      data: null,
      error: new Error('Supabase belum dikonfigurasi di js/config/config.js'),
    };
  }

  const { data, error } = await client
    .from(CONFIG.TABLES.CARDS)
    .insert([{ uid, owner_name, is_active }]);

  return { data, error };
}

export async function toggleCardStatus(id, isActive) {
  const client = getSupabaseClient();
  if (!client) {
    return {
      data: null,
      error: new Error('Supabase belum dikonfigurasi di js/config/config.js'),
    };
  }

  const { data, error } = await client
    .from(CONFIG.TABLES.CARDS)
    .update({ is_active: isActive })
    .eq('id', id);

  return { data, error };
}

export async function getDashboardStats() {
  const client = getSupabaseClient();
  if (!client) {
    return {
      activeCards: 0,
      totalCards: 0,
      totalLogs: 0,
      error: null,
      configured: false,
    };
  }

  const [activeCardsRes, totalCardsRes, logsRes] = await Promise.all([
    client
      .from(CONFIG.TABLES.CARDS)
      .select('id', { count: 'exact', head: true })
      .eq('is_active', true),
    client.from(CONFIG.TABLES.CARDS).select('id', { count: 'exact', head: true }),
    client.from(CONFIG.TABLES.LOGS).select('id', { count: 'exact', head: true }),
  ]);

  const firstError = activeCardsRes.error || totalCardsRes.error || logsRes.error || null;

  return {
    activeCards: activeCardsRes.count ?? 0,
    totalCards: totalCardsRes.count ?? 0,
    totalLogs: logsRes.count ?? 0,
    error: firstError,
    configured: true,
  };
}
