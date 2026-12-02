import { CONFIG } from '../config/config.js';
import { getCards, addCard, toggleCardStatus } from '../services/database.js';
import { mqttService } from '../services/mqtt.js';
import { escapeHtml, formatDateTime, formatUid, isValidHexUid } from '../utils/formatter.js';
import { showToast } from '../utils/notifications.js';

const SCAN_DURATION_SECONDS = 10;

let activeScanIntervalId = null;
let activeScanTimeoutId = null;
let unsubscribeScanMqtt = null;

export function cleanupManageCards() {
  if (activeScanIntervalId) {
    window.clearInterval(activeScanIntervalId);
    activeScanIntervalId = null;
  }
  if (activeScanTimeoutId) {
    window.clearTimeout(activeScanTimeoutId);
    activeScanTimeoutId = null;
  }
  if (typeof unsubscribeScanMqtt === 'function') {
    unsubscribeScanMqtt();
    unsubscribeScanMqtt = null;
  }
}

function renderCardsTable(cards, configured, error) {
  if (!configured) {
    return '<div class="empty-state">Konfigurasi Supabase di js/config/config.js untuk mengelola kartu RFID.</div>';
  }

  if (error) {
    return `<div class="empty-state">Gagal memuat daftar kartu: ${escapeHtml(error.message)}</div>`;
  }

  if (!cards.length) {
    return '<div class="empty-state">Belum ada kartu RFID yang terdaftar.</div>';
  }

  const rows = cards
    .map((card) => {
      const isActive = card.is_active !== false;
      return `
        <tr>
          <td><span class="uid-code">${escapeHtml(formatUid(card.uid))}</span></td>
          <td>${escapeHtml(card.owner_name || '-')}</td>
          <td>
            <span class="badge ${isActive ? 'badge-success' : 'badge-neutral'}">
              ${isActive ? 'Aktif' : 'Nonaktif'}
            </span>
          </td>
          <td>${escapeHtml(formatDateTime(card.created_at))}</td>
          <td>
            <div class="table-actions">
              <button
                type="button"
                class="btn btn-outline btn-sm"
                data-action="toggle"
                data-id="${escapeHtml(card.id)}"
                data-active="${isActive ? 'true' : 'false'}"
              >
                ${isActive ? 'Nonaktifkan' : 'Aktifkan'}
              </button>
            </div>
          </td>
        </tr>
      `;
    })
    .join('');

  return `
    <div class="table-wrapper">
      <table class="data-table">
        <thead>
          <tr>
            <th>UID Kartu</th>
            <th>Nama Pemilik</th>
            <th>Status</th>
            <th>Ditambahkan</th>
            <th>Aksi</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  `;
}

function openScanConfirmModal(uid, existingCards, container) {
  const existingModal = document.getElementById('scan-confirm-modal');
  existingModal?.remove();

  const alreadyRegistered = existingCards.some(
    (card) => formatUid(card.uid) === uid
  );

  const backdrop = document.createElement('div');
  backdrop.id = 'scan-confirm-modal';
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = `
    <div class="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="scan-modal-title">
      <div class="modal-header">
        <h3 id="scan-modal-title" class="modal-title">Konfirmasi Pendaftaran Kartu</h3>
        <button id="scan-modal-close" type="button" class="modal-close" aria-label="Tutup">&times;</button>
      </div>
      <form id="scan-modal-form">
        <div class="modal-body">
          <div class="form-group">
            <label>UID Kartu Terbaca</label>
            <div><span class="uid-code">${escapeHtml(uid)}</span></div>
          </div>
          ${
            alreadyRegistered
              ? '<div class="badge badge-warning">Kartu dengan UID ini sudah terdaftar di database.</div>'
              : ''
          }
          <div class="form-group">
            <label for="modal-owner-name">Nama Pengguna / Pemilik Kartu</label>
            <input
              id="modal-owner-name"
              name="owner_name"
              type="text"
              class="form-control"
              placeholder="Contoh: Budi Santoso"
              required
            />
          </div>
        </div>
        <div class="modal-footer">
          <button id="scan-modal-cancel" type="button" class="btn btn-outline">Batal</button>
          <button id="scan-modal-save" type="submit" class="btn btn-primary">Simpan Kartu</button>
        </div>
      </form>
    </div>
  `;

  document.body.appendChild(backdrop);

  const ownerInput = backdrop.querySelector('#modal-owner-name');
  const closeBtn = backdrop.querySelector('#scan-modal-close');
  const cancelBtn = backdrop.querySelector('#scan-modal-cancel');
  const saveBtn = backdrop.querySelector('#scan-modal-save');
  const modalForm = backdrop.querySelector('#scan-modal-form');

  const closeModal = () => backdrop.remove();

  closeBtn?.addEventListener('click', closeModal);
  cancelBtn?.addEventListener('click', closeModal);
  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) closeModal();
  });

  ownerInput?.focus();

  modalForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const owner_name = ownerInput?.value.trim() || '';

    if (!owner_name) {
      showToast('Nama pemilik kartu wajib diisi.', 'warning');
      return;
    }

    if (!isValidHexUid(uid, CONFIG.APP.UID_MIN_LENGTH, CONFIG.APP.UID_MAX_LENGTH)) {
      showToast('Format UID terbaca tidak valid.', 'error');
      return;
    }

    saveBtn.disabled = true;
    saveBtn.textContent = 'Menyimpan...';

    try {
      const { error: insertError } = await addCard({ uid, owner_name, is_active: true });
      if (insertError) {
        const isDuplicate =
          insertError.code === '23505' ||
          String(insertError.message || '').toLowerCase().includes('duplicate') ||
          String(insertError.message || '').toLowerCase().includes('unique');
        showToast(
          isDuplicate ? 'UID kartu sudah terdaftar.' : insertError.message,
          'error'
        );
        return;
      }

      closeModal();
      showToast(`Kartu ${uid} (${owner_name}) berhasil disimpan.`, 'success');
      renderManageCards(container);
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = 'Simpan Kartu';
    }
  });
}

export async function renderManageCards(container) {
  if (!container) return;

  cleanupManageCards();
  container.innerHTML = `<div class="loading-state">Memuat daftar kartu RFID...</div>`;
  const { data: cards, error, configured } = await getCards();

  if (error) {
    showToast(`Gagal memuat kartu: ${error.message}`, 'error');
  }

  container.innerHTML = `
    <section class="panel">
      <div class="panel-header">
        <h2 class="panel-title">Tambah Kartu</h2>
        <button id="btn-scan-card" type="button" class="btn btn-outline btn-sm">Scan Kartu (10 dtk)</button>
      </div>
      <div id="scan-status-banner" hidden></div>
      <form id="add-card-form" class="card-form-grid">
        <div class="form-group">
          <label for="card-uid">UID (hex)</label>
          <input id="card-uid" name="uid" type="text" class="form-control" placeholder="Contoh: A1B2C3D4" required />
        </div>
        <div class="form-group">
          <label for="owner-name">Nama pemilik</label>
          <input id="owner-name" name="owner_name" type="text" class="form-control" placeholder="Contoh: Budi Santoso" required />
        </div>
        <button id="add-card-submit" type="submit" class="btn btn-primary">Tambah</button>
      </form>
    </section>

    <section class="panel">
      <div class="panel-header cards-toolbar">
        <h2 class="panel-title">Daftar Kartu</h2>
        <button id="refresh-cards-btn" type="button" class="btn btn-outline btn-sm">Muat Ulang</button>
      </div>
      ${renderCardsTable(cards, configured, error)}
      <p class="helper-note">UID kartu yang ditolak tercatat pada Riwayat Akses dan dapat disalin ke formulir di atas.</p>
    </section>
  `;

  const scanBtn = container.querySelector('#btn-scan-card');
  const scanBanner = container.querySelector('#scan-status-banner');
  const form = container.querySelector('#add-card-form');
  const submitBtn = container.querySelector('#add-card-submit');

  const stopScanUi = () => {
    cleanupManageCards();
    if (scanBanner) {
      scanBanner.hidden = true;
      scanBanner.innerHTML = '';
    }
    if (scanBtn) {
      scanBtn.disabled = false;
      scanBtn.textContent = 'Scan Kartu (10 dtk)';
    }
  };

  scanBtn?.addEventListener('click', () => {
    if (!configured) {
      showToast('Konfigurasi Supabase di js/config/config.js terlebih dahulu.', 'warning');
      return;
    }

    if (mqttService.getStatus() !== 'connected') {
      showToast('MQTT belum terhubung. Pastikan koneksi MQTT aktif sebelum scan.', 'warning');
      return;
    }

    const eventTopic = mqttService.getTopics().EVENT;
    if (!eventTopic) {
      showToast('Topik event MQTT belum tersedia.', 'warning');
      return;
    }

    cleanupManageCards();
    let remaining = SCAN_DURATION_SECONDS;

    const renderBanner = () => {
      if (!scanBanner) return;
      scanBanner.hidden = false;
      scanBanner.innerHTML = `
        <div class="scan-banner">
          <div class="scan-banner-info">
            <span class="scan-countdown">${remaining} dtk</span>
            <span>Tempelkan kartu RFID ke pembaca ESP32 sekarang...</span>
          </div>
          <button id="btn-cancel-scan" type="button" class="btn btn-outline btn-sm">Batal</button>
        </div>
      `;
      scanBanner.querySelector('#btn-cancel-scan')?.addEventListener('click', () => {
        stopScanUi();
        showToast('Scan kartu dibatalkan.', 'info');
      });
    };

    scanBtn.disabled = true;
    scanBtn.textContent = 'Menunggu Kartu...';
    renderBanner();

    unsubscribeScanMqtt = mqttService.onMessage((topic, rawMessage) => {
      if (topic !== eventTopic) return;
      try {
        const payload = JSON.parse(rawMessage);
        const rawUid = payload?.card_uid || payload?.uid;
        if (!rawUid) return;

        const scannedUid = formatUid(rawUid);
        stopScanUi();
        openScanConfirmModal(scannedUid, cards, container);
      } catch {
        // Abaikan pesan non-JSON
      }
    });

    activeScanIntervalId = window.setInterval(() => {
      remaining -= 1;
      if (remaining > 0) {
        renderBanner();
      }
    }, 1000);

    activeScanTimeoutId = window.setTimeout(() => {
      stopScanUi();
      showToast('Waktu scan habis (10 detik). Tidak ada kartu yang terbaca.', 'warning');
    }, SCAN_DURATION_SECONDS * 1000);
  });

  form?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const uid = formatUid(form.uid.value);
    const owner_name = form.owner_name.value.trim();

    if (!uid || !owner_name) {
      showToast('UID kartu dan nama pemilik wajib diisi.', 'warning');
      return;
    }

    if (!isValidHexUid(uid, CONFIG.APP.UID_MIN_LENGTH, CONFIG.APP.UID_MAX_LENGTH)) {
      showToast(
        `UID harus berupa hexadecimal genap (${CONFIG.APP.UID_MIN_LENGTH}-${CONFIG.APP.UID_MAX_LENGTH} karakter), contoh: A1B2C3D4.`,
        'warning'
      );
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = 'Menyimpan...';

    try {
      const { error: insertError } = await addCard({ uid, owner_name, is_active: true });
      if (insertError) {
        const isDuplicate =
          insertError.code === '23505' ||
          String(insertError.message || '').toLowerCase().includes('duplicate') ||
          String(insertError.message || '').toLowerCase().includes('unique');
        showToast(
          isDuplicate ? 'UID kartu sudah terdaftar.' : insertError.message,
          'error'
        );
        return;
      }

      showToast('Kartu RFID berhasil ditambahkan.', 'success');
      renderManageCards(container);
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Tambah';
    }
  });

  container.querySelector('#refresh-cards-btn')?.addEventListener('click', () => {
    renderManageCards(container);
  });

  container.querySelectorAll('[data-action="toggle"]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-id');
      const currentActive = btn.getAttribute('data-active') === 'true';

      btn.disabled = true;
      try {
        const { error: updateError } = await toggleCardStatus(id, !currentActive);
        if (updateError) {
          showToast(updateError.message, 'error');
          return;
        }
        showToast('Status kartu diperbarui.', 'success');
        renderManageCards(container);
      } finally {
        btn.disabled = false;
      }
    });
  });
}
