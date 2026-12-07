export const AVATAR_COLORS = [
  '#5b5cf0',
  '#0f9e86',
  '#c2410c',
  '#7c3aed',
  '#0369a1',
  '#b45309',
  '#be123c',
  '#15803d',
];

/**
 * Resolve dark/light surface & text classes matching the SS Classes Admin Panel palette.
 */
export function getInstitutionTheme(isDarkMode) {
  return {
    cardCls: isDarkMode
      ? 'bg-[#111a33] border-[#22305a] text-[#eef1fb]'
      : 'bg-white border-[#dfe4f1] text-[#121933] shadow-2xs',
    panel2Cls: isDarkMode
      ? 'bg-[#16213f] border-[#22305a] text-[#eef1fb]'
      : 'bg-[#eef1f9] border-[#dfe4f1] text-[#121933]',
    btnOutlineCls: isDarkMode
      ? 'border-[#22305a] bg-[#111a33] text-[#eef1fb] hover:border-[#5b5cf0]'
      : 'border-[#dfe4f1] bg-white text-[#121933] hover:border-[#4b4ce0]',
    mutedCls: isDarkMode ? 'text-[#a3aecb]' : 'text-[#4f5a7a]',
    faintCls: isDarkMode ? 'text-[#7d89ad]' : 'text-[#6b7596]',
    lineCls: isDarkMode ? 'border-[#22305a]' : 'border-[#dfe4f1]',
    trackBgCls: isDarkMode ? 'bg-[#22305a]' : 'bg-[#dfe4f1]',
    rowHoverCls: isDarkMode ? 'hover:bg-[#16213f]' : 'hover:bg-[#eef1f9]',
    titleCls: isDarkMode ? 'text-[#eef1fb]' : 'text-[#121933]',
  };
}

export function normalizeStreamLabel(raw) {
  const up = String(raw || '').toUpperCase();
  if (up.includes('NEET')) return 'NEET';
  if (up.includes('JEE')) return 'JEE';
  if (up.includes('FOUND')) return 'Foundation';
  return raw || 'General';
}

export function getStreamTagClasses(exam, isDarkMode) {
  const norm = String(exam || '').toUpperCase();
  if (norm.includes('NEET')) {
    return isDarkMode ? 'bg-[#16213f] text-[#2fd4b5]' : 'bg-[#eef1f9] text-[#0f9e86]';
  }
  if (norm.includes('JEE')) {
    return isDarkMode ? 'bg-[#16213f] text-[#f6b54a]' : 'bg-[#eef1f9] text-[#b8740a]';
  }
  return isDarkMode ? 'bg-[#16213f] text-[#9aa8ff]' : 'bg-[#eef1f9] text-[#5560d8]';
}

export function getScoreColor(val, isDarkMode = true) {
  const n = Number(val || 0);
  if (n < 45) return isDarkMode ? '#ff7a7a' : '#c93838';
  if (n < 60) return isDarkMode ? '#f6b54a' : '#b8740a';
  return isDarkMode ? '#3ddc97' : '#13865a';
}

export function formatDelta(val) {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return null;
  const num = Number(val);
  const absStr = Math.abs(num).toFixed(1);
  if (num > 0) return { text: `+${absStr}`, tone: 'up' };
  if (num < 0) return { text: `−${absStr}`, tone: 'down' };
  return { text: '±0.0', tone: 'neutral' };
}

export function getInitials(name) {
  const parts = String(name || 'ST').trim().split(/\s+/);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return String(parts[0] || 'ST').slice(0, 2).toUpperCase();
}
