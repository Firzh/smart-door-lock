import {
  deleteAllAccessLogs,
  exportAccessLogsToCsv,
  getAccessLogs,
} from '../services/database.js';
import { renderAccessTable } from '../components/access-table.js';
import { showToast } from '../utils/notifications.js';

function openClearLogsModal(totalCount, onConfirm) {
  const existing = document.getElementById('clear-logs-modal');
  existing?.remove();

  const backdrop = document.createElement('div');
  backdrop.id = 'clear-logs-modal';
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = `
    <div class="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="clear-logs-title">
      <div class="modal-header">
        <h3 id="clear-logs-title" class="modal-title">Hapus Semua Riwayat Akses?</h3>
        <button id="clear-modal-close" type="button" class="modal-close" aria-label="Tutup">&times;</button>
      </div>
      <div class="modal-body">
        <p>
          Anda akan menghapus <strong>${totalCount}</strong> catatan riwayat akses secara permanen dari database Supabase.
          Tindakan ini tidak dapat dibatalkan.
        </p>
      </div>
      <div class="modal-footer">
        <button id="clear-modal-cancel" type="button" class="btn btn-outline">Batal</button>
        <button id="clear-modal-confirm" type="button" class="btn btn-danger">Ya, Hapus Semua</button>
      </div>
    </div>
  `;

  document.body.appendChild(backdrop);

  const closeBtn = backdrop.querySelector('#clear-modal-close');
  const cancelBtn = backdrop.querySelector('#clear-modal-cancel');
  const confirmBtn = backdrop.querySelector('#clear-modal-confirm');

  const closeModal = () => backdrop.remove();

  closeBtn?.addEventListener('click', closeModal);
  cancelBtn?.addEventListener('click', closeModal);
  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) closeModal();
  });

  confirmBtn?.addEventListener('click', async () => {
    confirmBtn.disabled = true;
    confirmBtn.textContent = 'Menghapus...';
    try {
      await onConfirm(closeModal);
    } finally {
      confirmBtn.disabled = false;
      confirmBtn.textContent = 'Ya, Hapus Semua';
    }
  });
}

export async function renderAccessLogs(container) {
  if (!container) return;

  container.innerHTML = `<div class="loading-state">Memuat riwayat akses...</div>`;
  const { data: allLogs, error, configured } = await getAccessLogs(100);

  if (error) {
    showToast(`Gagal memuat log akses: ${error.message}`, 'error');
  }

  const emptyMessage = !configured
    ? 'Konfigurasi Supabase di js/config/config.js untuk menampilkan riwayat akses.'
    : error
      ? `Gagal memuat riwayat akses: ${error.message}`
      : 'Belum ada riwayat akses.';

  container.innerHTML = `
    <section class="panel">
      <div class="panel-header logs-toolbar">
        <h2 class="panel-title">Riwayat Akses Pintu</h2>
        <div class="toolbar-filters">
          <input
            id="log-search-input"
            type="search"
            class="form-control"
            placeholder="Cari UID, pemilik, perangkat, atau alasan..."
            style="width: 240px;"
          />
          <select id="log-status-filter" class="form-control" style="width: 170px;">
            <option value="all">Semua Hasil</option>
            <option value="GRANTED">Diterima (GRANTED)</option>
            <option value="DENIED">Ditolak (DENIED)</option>
          </select>
          <button id="export-logs-btn" type="button" class="btn btn-outline btn-sm">Export CSV</button>
          <button id="clear-logs-btn" type="button" class="btn btn-danger btn-sm">Hapus Riwayat</button>
          <button id="refresh-logs-btn" type="button" class="btn btn-outline btn-sm">Muat Ulang</button>
        </div>
      </div>

      <div id="logs-table-container">
        ${renderAccessTable(allLogs, emptyMessage)}
      </div>
    </section>
  `;

  const searchInput = container.querySelector('#log-search-input');
  const statusSelect = container.querySelector('#log-status-filter');
  const tableContainer = container.querySelector('#logs-table-container');
  let currentFilteredLogs = allLogs;

  function applyFilters() {
    if (error || !configured) return;

    const query = (searchInput?.value || '').trim().toLowerCase();
    const resultFilter = statusSelect?.value || 'all';

    currentFilteredLogs = allLogs.filter((log) => {
      const uid = String(log.uid || '').toLowerCase();
      const ownerName = String(log.authorized_cards?.owner_name || '').toLowerCase();
      const deviceId = String(log.device_id || '').toLowerCase();
      const method = String(log.method || '').toLowerCase();
      const reason = String(log.reason || '').toLowerCase();
      const result = String(log.result || '').toUpperCase();

      const matchesQuery =
        !query ||
        uid.includes(query) ||
        ownerName.includes(query) ||
        deviceId.includes(query) ||
        method.includes(query) ||
        reason.includes(query);

      const matchesResult = resultFilter === 'all' || result === resultFilter;
      return matchesQuery && matchesResult;
    });

    if (tableContainer) {
      tableContainer.innerHTML = renderAccessTable(
        currentFilteredLogs,
        'Tidak ada log yang cocok dengan filter.'
      );
    }
  }

  searchInput?.addEventListener('input', applyFilters);
  statusSelect?.addEventListener('change', applyFilters);

  container.querySelector('#export-logs-btn')?.addEventListener('click', () => {
    const result = exportAccessLogsToCsv(currentFilteredLogs);
    if (result.ok) {
      showToast(`Berhasil mengekspor ${result.count} baris ke ${result.filename}.`, 'success');
    } else {
      showToast(result.error?.message || 'Tidak ada data untuk diekspor.', 'warning');
    }
  });

  container.querySelector('#clear-logs-btn')?.addEventListener('click', () => {
    if (!configured) {
      showToast('Konfigurasi Supabase di js/config/config.js terlebih dahulu.', 'warning');
      return;
    }
    if (!allLogs.length) {
      showToast('Riwayat akses sudah kosong.', 'info');
      return;
    }

    openClearLogsModal(allLogs.length, async (closeModal) => {
      const { error: deleteError } = await deleteAllAccessLogs();
      if (deleteError) {
        showToast(`Gagal menghapus riwayat: ${deleteError.message}`, 'error');
        return;
      }

      closeModal();
      showToast('Semua riwayat akses berhasil dihapus.', 'success');
      renderAccessLogs(container);
    });
  });

  container.querySelector('#refresh-logs-btn')?.addEventListener('click', () => {
    renderAccessLogs(container);
  });
}
