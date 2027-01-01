import type { CustomField } from './types';

// Nilai contoh pratinjau di tab Custom Field (resep prototype: renderCustomFieldsTab).
export function formatPreviewValue(field: CustomField): string {
  if (field.field_type === 'pilihan') return field.options[0] ?? 'DP';
  if (field.field_type === 'angka') {
    const formatted = '45.000.000';
    return field.prefix ? `${field.prefix} ${formatted}` : formatted;
  }
  if (field.field_type === 'tanggal') return '2026-12-10';
  if (field.field_type === 'checkbox') return 'Ya (tercentang)';
  return field.name === 'Nomor WhatsApp' ? '0800-0000-0123' : '-';
}

const NUMBER_FORMATTER = new Intl.NumberFormat('id-ID', {
  maximumFractionDigits: 6,
});

export function formatAngka(value: string): string {
  const num = Number(value);
  if (!Number.isFinite(num)) return value;
  return NUMBER_FORMATTER.format(num);
}

export function formatTanggalRingkas(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return value;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

export function isValidAngka(raw: string): boolean {
  const value = raw.trim();
  if (!/^-?\d+(\.\d+)?$/.test(value)) return false;
  const body = value.replace(/^-/, '');
  const dotIndex = body.indexOf('.');
  const intRaw = dotIndex >= 0 ? body.slice(0, dotIndex) : body;
  const fracPart = dotIndex >= 0 ? body.slice(dotIndex + 1) : '';
  if (fracPart.length > 6) return false;
  // Digit-exact bound |v| <= 1e15 (identik backend): float64 tidak dapat
  // membedakan 1000000000000000.000001 dari 1e15.
  const intPart = intRaw.replace(/^0+/, '') || '0';
  if (intPart.length > 16) return false;
  if (intPart.length === 16) {
    if (intPart !== '1000000000000000') return false;
    if (/[1-9]/.test(fracPart)) return false;
  }
  return true;
}
