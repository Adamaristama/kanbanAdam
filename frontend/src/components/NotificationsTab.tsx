import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Clock } from 'lucide-react';
import { ApiError, getTelegramStatus, sendTelegramTest } from '../lib/api';
import { formatDateTimeWIB } from '../lib/date';
import { LockIcon } from './Icons';

interface NotificationsTabProps {
  offline: boolean;
}

function statusPill(status: {
  configured: boolean;
  enabled: boolean;
  active: boolean;
  schedule_time: string;
  timezone: string;
}): { label: string; className: string } {
  if (!status.configured) {
    return { label: 'Belum dikonfigurasi di .env', className: 'is-unconfigured' };
  }
  if (status.active) {
    const tzShort = status.timezone === 'Asia/Jakarta' ? 'WIB' : status.timezone;
    return { label: `Aktif · ${status.schedule_time} ${tzShort}`, className: 'is-active' };
  }
  if (!status.enabled) {
    return { label: 'Nonaktif', className: 'is-disabled' };
  }
  return { label: 'Belum lengkap di .env', className: 'is-unconfigured' };
}

export function NotificationsTab({ offline }: NotificationsTabProps) {
  const queryClient = useQueryClient();
  const [sendError, setSendError] = useState<string | null>(null);
  const [sentMessage, setSentMessage] = useState<string | null>(null);

  const statusQuery = useQuery({
    queryKey: ['telegram-status'],
    queryFn: getTelegramStatus,
  });
  const status = statusQuery.data;
  const pill = status
    ? statusPill(status)
    : { label: 'Belum dimuat', className: 'is-disabled' };

  const testMutation = useMutation({
    mutationFn: sendTelegramTest,
    onSuccess: async (result) => {
      setSendError(null);
      const delivery = `Berhasil ${result.sent_count} · Gagal ${result.failed_count}`;
      const tasks = `Terlambat ${result.overdue_count} · Hari ini ${result.today_count}`;
      setSentMessage(
        result.status === 'partial'
          ? `Sebagian ringkasan terkirim. ${delivery}. ${tasks}.`
          : `Ringkasan terkirim. ${delivery}. ${tasks}.`
      );
      await queryClient.invalidateQueries({ queryKey: ['telegram-status'] });
    },
    onError: (err) => {
      setSentMessage(null);
      if (err instanceof ApiError && err.status === 400) {
        setSendError('Telegram belum lengkap dikonfigurasi di .env.');
      } else if (err instanceof ApiError && err.status === 502) {
        const sent = err.sentCount ?? 0;
        const failed = err.failedCount ?? 0;
        const delivery = `Berhasil ${sent} · Gagal ${failed}`;
        const serverMsg = err.message
          .replace(/bot\d+:[A-Za-z0-9_-]+/gi, '[token disembunyikan]')
          .trim();
        setSendError(
          serverMsg && serverMsg !== 'Gagal mengirim ringkasan ke Telegram. Coba lagi.'
            ? `${serverMsg} ${delivery}.`
            : `Gagal mengirim ringkasan ke Telegram. ${delivery}. Coba lagi.`
        );
      } else {
        setSendError(err instanceof ApiError ? err.message : 'Gagal mengirim ringkasan. Coba lagi.');
      }
      void queryClient.invalidateQueries({ queryKey: ['telegram-status'] });
    },
  });

  const canSend = Boolean(status?.configured) && !offline && !testMutation.isPending;
  const sendDisabledReason = !status?.configured
    ? 'Lengkapi variabel Telegram di .env mesin target untuk mengaktifkan pengiriman.'
    : offline
      ? 'Pengiriman dinonaktifkan saat offline.'
      : null;

  const lastRun = status?.last_run ?? null;
  const lastStatusLabel = !lastRun
    ? 'Belum pernah'
    : lastRun.status === 'sent'
      ? 'Berhasil'
      : lastRun.status === 'partial'
        ? 'Sebagian berhasil'
        : lastRun.status === 'failed'
          ? 'Gagal'
          : lastRun.status === 'skipped'
            ? 'Dilewati'
            : lastRun.status;
  const lastPillClass = !lastRun
    ? 'is-disabled'
    : lastRun.status === 'sent'
      ? 'is-active'
      : 'is-unconfigured';
  const lastRunText = lastRun?.sent_at
    ? formatDateTimeWIB(lastRun.sent_at)
    : lastRun
      ? '—'
      : 'Belum pernah dikirim';
  const lastSummary = lastRun
    ? `Terlambat ${lastRun.overdue_count} · Hari ini ${lastRun.today_count} · Berhasil ${lastRun.sent_count ?? 0} · Gagal ${lastRun.failed_count ?? 0}`
    : 'Belum ada ringkasan terkirim.';
  const lastErrorMessage = lastRun?.error_message
    ? lastRun.error_message.replace(/bot\d+:[A-Za-z0-9_-]+/gi, '[token disembunyikan]')
    : '';

  return (
    <div className="settings-body notif-panel">
      {statusQuery.isError && (
        <div className="banner banner-danger" role="alert">
          <AlertTriangle size={16} strokeWidth={1.9} aria-hidden="true" />
          <p>
            {statusQuery.error instanceof ApiError
              ? statusQuery.error.message
              : 'Gagal memuat status notifikasi.'}
          </p>
          <button type="button" className="btn-secondary" onClick={() => statusQuery.refetch()}>
            Coba Lagi
          </button>
        </div>
      )}

      <section className="notif-status-card" aria-label="Status ringkasan Telegram">
        <div className="notif-card-head">
          <h3 className="detail-section-title">Ringkasan Harian Telegram</h3>
          <span className={`notif-status-pill ${pill.className}`}>{pill.label}</span>
        </div>
        {statusQuery.isPending ? (
          <p className="detail-empty" role="status">
            Memuat status...
          </p>
        ) : (
          <>
            <div className="notif-meta-grid">
              <div className="notif-meta-cell">
                <span className="notif-meta-label">Jadwal Harian</span>
                <span className="notif-meta-value tabular-nums">
                  {status ? `${status.schedule_time} ${status.timezone === 'Asia/Jakarta' ? 'WIB' : status.timezone}` : '—'}
                </span>
              </div>
              <div className="notif-meta-cell">
                <span className="notif-meta-label">Status .env</span>
                <span className="notif-meta-value">
                  {status?.configured
                    ? `Terkonfigurasi · ${status.target_count ?? 0} tujuan (rahasia disembunyikan)`
                    : 'Belum lengkap di .env'}
                </span>
              </div>
              <div className="notif-meta-cell">
                <span className="notif-meta-label">Cakupan</span>
                <span className="notif-meta-value">Semua workspace</span>
              </div>
            </div>
          </>
        )}
      </section>

      <section className="notif-delivery-card" aria-label="Kirim ringkasan sekarang">
        <div className="notif-card-head">
          <h3 className="detail-section-title">Pengiriman Terakhir</h3>
          <span className={`notif-status-pill ${lastPillClass}`}>{lastStatusLabel}</span>
        </div>
        <div className="notif-delivery-row">
          <div className="notif-last-run">
            <span className="notif-meta-label">Terakhir dikirim</span>
            <span className="notif-meta-value tabular-nums">{lastRunText}</span>
            <span className="today-section-sub tabular-nums">{lastSummary}</span>
            {lastErrorMessage && (
              <span className="inline-error" role="alert">
                {lastErrorMessage}
              </span>
            )}
          </div>
          <button
            type="button"
            className="btn-send-digest"
            aria-busy={testMutation.isPending || undefined}
            disabled={!canSend}
            title={sendDisabledReason ?? undefined}
            onClick={() => {
              setSendError(null);
              setSentMessage(null);
              testMutation.mutate();
            }}
          >
            <Clock size={14} strokeWidth={1.9} aria-hidden="true" />
            <span>{testMutation.isPending ? 'Mengirim ringkasan...' : 'Kirim Ringkasan Sekarang'}</span>
          </button>
        </div>
        {sendDisabledReason && (
          <p className="lock-reason">
            <LockIcon size={12} />
            <span>{sendDisabledReason}</span>
          </p>
        )}
        {sendError && (
          <p className="inline-error" role="alert">
            {sendError}
          </p>
        )}
        {sentMessage && (
          <p className="banner banner-success" role="status">
            {sentMessage}
          </p>
        )}
      </section>

      <section className="notif-preview-box" aria-label="Pratinjau format pesan">
        <h3 className="detail-section-title">Pratinjau Format Pesan</h3>
        <pre className="notif-message-preview">
{`Ringkasan Kanban Harian — Kamis, 31 Des 2026 (07:00 WIB)

Terlambat (2):
- [Proyek Klien / Dikerjakan] Integrasi halaman tagihan otomatis (Tinggi · 28 Des)
- [Pribadi / Berjalan] Perbarui catatan anggaran rumah tangga (Sedang · 29 Des)

Hari ini (3):
- [Proyek Klien / Menunggu Klien] Konfirmasi persetujuan kontrak tahap 2 (Tinggi · 31 Des)
- [Proyek Klien / Dikerjakan] Finalisasi revisi desain dasbor (Sedang · 31 Des)
- [Pribadi / Belum] Jadwalkan servis rutin kendaraan (Rendah · 31 Des)

Total perlu perhatian: 5 tugas aktif lintas 2 workspace.`}
        </pre>
      </section>

      <section className="notif-env-guide" aria-label="Panduan variabel .env">
        <h3 className="detail-section-title">Panduan Variabel .env (Read-Only)</h3>
        <ul className="notif-env-list">
          <li className="notif-env-item">
            <code className="notif-env-key">TELEGRAM_BOT_TOKEN</code>
            <span>Token bot Telegram (rahasia, hanya di .env mesin target).</span>
          </li>
          <li className="notif-env-item">
            <code className="notif-env-key">TELEGRAM_CHAT_ID</code>
            <span>
              Satu chat ID, atau beberapa tujuan dipisahkan koma. Gunakan format chat_id maupun
              chat_id:topic_id untuk grup bertopic (mis. chat_id:topic_id,id-kedua) untuk mengirim ke
              banyak tujuan sekaligus. Nilai duplikat dan spasi diabaikan. Rahasia, hanya di .env mesin
              target.
            </span>
          </li>
          <li className="notif-env-item">
            <code className="notif-env-key">TELEGRAM_DIGEST_ENABLED</code>
            <span>Aktifkan ringkasan harian (true/false).</span>
          </li>
          <li className="notif-env-item">
            <code className="notif-env-key">TELEGRAM_DIGEST_TIME</code>
            <span>Jam kirim harian WIB, misalnya 07:00.</span>
          </li>
        </ul>
        <div className="notif-security-note">
          <LockIcon size={14} />
          <span>
            Nilai token, chat ID, dan topic ID tidak pernah ditampilkan atau diinput di UI. Isi
            variabel hanya di berkas .env pada mesin target.
          </span>
        </div>
      </section>
    </div>
  );
}
