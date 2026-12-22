export interface SchoolThemePalette {
  brand: string;
  brandAccent: string;
  primary: string;
  primaryHover: string;
  primarySoft: string;
  primaryForeground: string;
  link: string;
  background: string;
  sidebar: string;
  border: string;
  borderStrong: string;
  secondary: string;
}

export interface SchoolThemeDef {
  id: string;
  shortName: string;
  fullName: string;
  swatchHex: string;
  light: SchoolThemePalette;
  dark: SchoolThemePalette;
}

export const THEME_SWATCHES: readonly string[] = [
  '#c8102e', // HUST crimson
  '#164488', // DAV navy
  '#8f1d38', // AJC burgundy
  '#0f7648', // VNU emerald
  '#0277bd', // HCMUT cobalt
  '#0e7490', // UIT teal
  '#ea580c', // FPT orange
  '#6d28d9', // Custom violet
];

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

function hexToRgb(hex: string): [number, number, number] | null {
  const clean = hex.trim().replace(/^#/, '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return null;
  const num = parseInt(full, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function rgbToHex(r: number, g: number, b: number): string {
  const to = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  const l = (max + min) / 2;
  let s = 0;
  if (d !== 0) {
    s = d / (1 - Math.abs(2 * l - 1));
    switch (max) {
      case rn:
        h = ((gn - bn) / d) % 6;
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      default:
        h = (rn - gn) / d + 4;
        break;
    }
    h *= 60;
    if (h < 0) h += 360;
  }
  return [h, s, l];
}

function hslToHex(h: number, s: number, l: number): string {
  const hh = ((h % 360) + 360) % 360;
  const ss = clamp01(s);
  const ll = clamp01(l);
  const c = (1 - Math.abs(2 * ll - 1)) * ss;
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
  const m = ll - c / 2;
  let rn = 0;
  let gn = 0;
  let bn = 0;
  if (hh < 60) {
    rn = c; gn = x; bn = 0;
  } else if (hh < 120) {
    rn = x; gn = c; bn = 0;
  } else if (hh < 180) {
    rn = 0; gn = c; bn = x;
  } else if (hh < 240) {
    rn = 0; gn = x; bn = c;
  } else if (hh < 300) {
    rn = x; gn = 0; bn = c;
  } else {
    rn = c; gn = 0; bn = x;
  }
  return rgbToHex((rn + m) * 255, (gn + m) * 255, (bn + m) * 255);
}

function relativeLuminance(hex: string): number {
  const rgb = hexToRgb(hex) || [0, 0, 0];
  const lin = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

function contrastingInk(bgHex: string): string {
  return relativeLuminance(bgHex) > 0.48 ? '#111827' : '#ffffff';
}

export function buildPaletteFromHex(hex: string): { light: SchoolThemePalette; dark: SchoolThemePalette } {
  const rgb = hexToRgb(hex) || hexToRgb('#6d28d9')!;
  const [h, s, l] = rgbToHsl(rgb[0], rgb[1], rgb[2]);
  const sat = Math.max(0.45, Math.min(0.85, s));

  const lightPrimary = hslToHex(h, sat, Math.max(0.32, Math.min(0.45, l)));
  const lightHover = hslToHex(h, sat, Math.max(0.24, Math.min(0.38, l - 0.07)));
  const lightAccent = hslToHex((h + 18) % 360, Math.min(0.88, sat + 0.06), Math.min(0.54, l + 0.1));

  const darkPrimary = hslToHex(h, Math.min(0.85, sat + 0.05), 0.72);
  const darkHover = hslToHex(h, Math.min(0.88, sat + 0.08), 0.8);
  const darkBrand = hslToHex(h, Math.min(0.85, sat + 0.05), 0.54);
  const darkAccent = hslToHex((h + 18) % 360, Math.min(0.9, sat + 0.08), 0.64);

  return {
    light: {
      brand: hslToHex(h, s, Math.max(0.28, Math.min(0.48, l))),
      brandAccent: lightAccent,
      primary: lightPrimary,
      primaryHover: lightHover,
      primarySoft: hslToHex(h, Math.min(0.75, sat * 0.85), 0.95),
      primaryForeground: contrastingInk(lightPrimary),
      link: lightPrimary,
      background: hslToHex(h, 0.24, 0.965),
      sidebar: hslToHex(h, 0.2, 0.948),
      border: hslToHex(h, 0.16, 0.9),
      borderStrong: hslToHex(h, 0.16, 0.85),
      secondary: hslToHex(h, 0.2, 0.945),
    },
    dark: {
      brand: darkBrand,
      brandAccent: darkAccent,
      primary: darkPrimary,
      primaryHover: darkHover,
      primarySoft: hslToHex(h, Math.min(0.45, sat * 0.55), 0.2),
      primaryForeground: '#0b1020',
      link: darkHover,
      background: hslToHex(h, 0.22, 0.068),
      sidebar: hslToHex(h, 0.2, 0.085),
      border: hslToHex(h, 0.18, 0.18),
      borderStrong: hslToHex(h, 0.18, 0.24),
      secondary: hslToHex(h, 0.2, 0.15),
    },
  };
}

export const SCHOOL_THEMES: Record<string, SchoolThemeDef> = {
  hust: {
    id: 'hust',
    shortName: 'HUST',
    fullName: 'ĐH Bách khoa Hà Nội',
    swatchHex: '#c8102e',
    light: {
      brand: '#c8102e',
      brandAccent: '#e11d48',
      primary: '#b91c2c',
      primaryHover: '#991524',
      primarySoft: '#fdecef',
      primaryForeground: '#ffffff',
      link: '#b91c2c',
      background: '#f8f5f6',
      sidebar: '#f4eff1',
      border: '#ebe2e4',
      borderStrong: '#dfd2d6',
      secondary: '#f3eef0',
    },
    dark: {
      brand: '#e2334f',
      brandAccent: '#fb7185',
      primary: '#f87171',
      primaryHover: '#fca5a5',
      primarySoft: '#3f1920',
      primaryForeground: '#1a090c',
      link: '#fca5a5',
      background: '#110e10',
      sidebar: '#161215',
      border: '#2d2326',
      borderStrong: '#3d2f34',
      secondary: '#241b1e',
    },
  },
  dav: {
    id: 'dav',
    shortName: 'DAV',
    fullName: 'Học viện Ngoại giao',
    swatchHex: '#164488',
    light: {
      brand: '#164488',
      brandAccent: '#2563eb',
      primary: '#1d4f9a',
      primaryHover: '#163d78',
      primarySoft: '#eaf1fc',
      primaryForeground: '#ffffff',
      link: '#1d4f9a',
      background: '#f3f6fb',
      sidebar: '#edf2f9',
      border: '#dde5f1',
      borderStrong: '#cbd7ea',
      secondary: '#ecf1f8',
    },
    dark: {
      brand: '#3b82f6',
      brandAccent: '#60a5fa',
      primary: '#7aa9f9',
      primaryHover: '#9fc0fb',
      primarySoft: '#162847',
      primaryForeground: '#081224',
      link: '#9fc0fb',
      background: '#0c1119',
      sidebar: '#101723',
      border: '#212d42',
      borderStrong: '#2e3e59',
      secondary: '#192334',
    },
  },
  ajc: {
    id: 'ajc',
    shortName: 'AJC',
    fullName: 'Học viện Báo chí & Tuyên truyền',
    swatchHex: '#8f1d38',
    light: {
      brand: '#8f1d38',
      brandAccent: '#d97706',
      primary: '#8f1d38',
      primaryHover: '#73162c',
      primarySoft: '#f9ebef',
      primaryForeground: '#ffffff',
      link: '#8f1d38',
      background: '#f9f5f5',
      sidebar: '#f5efef',
      border: '#ebe0e2',
      borderStrong: '#decfd2',
      secondary: '#f4eded',
    },
    dark: {
      brand: '#d94868',
      brandAccent: '#f59e0b',
      primary: '#f0829c',
      primaryHover: '#f7a5b8',
      primarySoft: '#3d1924',
      primaryForeground: '#1a090f',
      link: '#f7a5b8',
      background: '#130e10',
      sidebar: '#181214',
      border: '#302226',
      borderStrong: '#402d33',
      secondary: '#261a1e',
    },
  },
  edusoft: {
    id: 'edusoft',
    shortName: 'PTIT',
    fullName: 'Edusoft / PTIT & Khối Tín chỉ',
    swatchHex: '#d92d20',
    light: {
      brand: '#d92d20',
      brandAccent: '#ea580c',
      primary: '#c92a1e',
      primaryHover: '#a62218',
      primarySoft: '#feeee9',
      primaryForeground: '#ffffff',
      link: '#c92a1e',
      background: '#faf5f4',
      sidebar: '#f5efed',
      border: '#ede2df',
      borderStrong: '#e0d0cc',
      secondary: '#f4edea',
    },
    dark: {
      brand: '#f04438',
      brandAccent: '#fb923c',
      primary: '#fb8275',
      primaryHover: '#fda49a',
      primarySoft: '#3f1b17',
      primaryForeground: '#1b0907',
      link: '#fda49a',
      background: '#130e0e',
      sidebar: '#181212',
      border: '#302322',
      borderStrong: '#42302e',
      secondary: '#251a19',
    },
  },
  ulis: {
    id: 'ulis',
    shortName: 'ULIS',
    fullName: 'ĐH Ngoại ngữ – ĐHQGHN',
    swatchHex: '#005aab',
    light: {
      brand: '#005aab',
      brandAccent: '#0ea5e9',
      primary: '#005aab',
      primaryHover: '#004687',
      primarySoft: '#e8f3fc',
      primaryForeground: '#ffffff',
      link: '#005aab',
      background: '#f2f7fc',
      sidebar: '#ebf3fa',
      border: '#dae6f2',
      borderStrong: '#c5d7ea',
      secondary: '#e9f1f9',
    },
    dark: {
      brand: '#2684d8',
      brandAccent: '#38bdf8',
      primary: '#66b2f5',
      primaryHover: '#91c9f9',
      primarySoft: '#122940',
      primaryForeground: '#061421',
      link: '#91c9f9',
      background: '#0b1219',
      sidebar: '#0f1822',
      border: '#1e2f42',
      borderStrong: '#2a4159',
      secondary: '#162433',
    },
  },
  vnu: {
    id: 'vnu',
    shortName: 'VNU',
    fullName: 'ĐHQG Hà Nội / UET',
    swatchHex: '#0f7648',
    light: {
      brand: '#0f7648',
      brandAccent: '#16a34a',
      primary: '#0f7648',
      primaryHover: '#0b5d38',
      primarySoft: '#e7f5ee',
      primaryForeground: '#ffffff',
      link: '#0f7648',
      background: '#f3f8f5',
      sidebar: '#ecf4ef',
      border: '#dce9e1',
      borderStrong: '#cadccf',
      secondary: '#ebf3ee',
    },
    dark: {
      brand: '#22a669',
      brandAccent: '#4ade80',
      primary: '#5cd49b',
      primaryHover: '#84e1b5',
      primarySoft: '#133325',
      primaryForeground: '#061a11',
      link: '#84e1b5',
      background: '#0c1310',
      sidebar: '#101915',
      border: '#203229',
      borderStrong: '#2c4438',
      secondary: '#182620',
    },
  },
  hcmut: {
    id: 'hcmut',
    shortName: 'BKU',
    fullName: 'ĐH Bách khoa TP.HCM',
    swatchHex: '#0277bd',
    light: {
      brand: '#0277bd',
      brandAccent: '#0ea5e9',
      primary: '#0270b3',
      primaryHover: '#025a90',
      primarySoft: '#e6f3fb',
      primaryForeground: '#ffffff',
      link: '#0270b3',
      background: '#f2f7fb',
      sidebar: '#ebf2f8',
      border: '#dbe6f0',
      borderStrong: '#c7d7e6',
      secondary: '#e9f1f7',
    },
    dark: {
      brand: '#29a3eb',
      brandAccent: '#38bdf8',
      primary: '#63bef5',
      primaryHover: '#8fd2f9',
      primarySoft: '#122c3f',
      primaryForeground: '#061621',
      link: '#8fd2f9',
      background: '#0b1218',
      sidebar: '#0f1821',
      border: '#1f2f3f',
      borderStrong: '#2c4257',
      secondary: '#162330',
    },
  },
  uit: {
    id: 'uit',
    shortName: 'UIT',
    fullName: 'ĐH CNTT – ĐHQG TP.HCM',
    swatchHex: '#0e7490',
    light: {
      brand: '#0e7490',
      brandAccent: '#06b6d4',
      primary: '#0e7490',
      primaryHover: '#0c5e75',
      primarySoft: '#e6f5f9',
      primaryForeground: '#ffffff',
      link: '#0e7490',
      background: '#f2f8f9',
      sidebar: '#ebf3f5',
      border: '#dbe8eb',
      borderStrong: '#c6dae0',
      secondary: '#eaf2f4',
    },
    dark: {
      brand: '#22a3c7',
      brandAccent: '#22d3ee',
      primary: '#5ccae6',
      primaryHover: '#88dbed',
      primarySoft: '#112f38',
      primaryForeground: '#05171c',
      link: '#88dbed',
      background: '#0b1315',
      sidebar: '#0f1a1d',
      border: '#1f3136',
      borderStrong: '#2c444b',
      secondary: '#162529',
    },
  },
  econ: {
    id: 'econ',
    shortName: 'NEU',
    fullName: 'NEU / FTU / Khối Kinh tế',
    swatchHex: '#4338ca',
    light: {
      brand: '#4338ca',
      brandAccent: '#6366f1',
      primary: '#3f35bf',
      primaryHover: '#32299e',
      primarySoft: '#eeeffe',
      primaryForeground: '#ffffff',
      link: '#3f35bf',
      background: '#f4f5fb',
      sidebar: '#eef0f8',
      border: '#e1e3f2',
      borderStrong: '#cfd3ea',
      secondary: '#eceef7',
    },
    dark: {
      brand: '#6c6cf1',
      brandAccent: '#818cf8',
      primary: '#979ff9',
      primaryHover: '#b4bafb',
      primarySoft: '#222252',
      primaryForeground: '#0c0c24',
      link: '#b4bafb',
      background: '#0e0f18',
      sidebar: '#121421',
      border: '#252740',
      borderStrong: '#333657',
      secondary: '#1b1d30',
    },
  },
  fpt: {
    id: 'fpt',
    shortName: 'FPT',
    fullName: 'ĐH FPT',
    swatchHex: '#ea580c',
    light: {
      brand: '#ea580c',
      brandAccent: '#f97316',
      primary: '#c94a07',
      primaryHover: '#a63c05',
      primarySoft: '#fff0e6',
      primaryForeground: '#ffffff',
      link: '#c94a07',
      background: '#fbf6f2',
      sidebar: '#f6efe9',
      border: '#eee2d8',
      borderStrong: '#e2d0c2',
      secondary: '#f5ede7',
    },
    dark: {
      brand: '#f97316',
      brandAccent: '#fb923c',
      primary: '#fb9a5c',
      primaryHover: '#fcb88c',
      primarySoft: '#3d2210',
      primaryForeground: '#1a0c04',
      link: '#fcb88c',
      background: '#140f0c',
      sidebar: '#19130f',
      border: '#32261e',
      borderStrong: '#453429',
      secondary: '#261c16',
    },
  },
  custom: {
    id: 'custom',
    shortName: 'TKB',
    fullName: 'Trường tùy chỉnh',
    swatchHex: '#6d28d9',
    light: {
      brand: '#6d28d9',
      brandAccent: '#8b5cf6',
      primary: '#6d28d9',
      primaryHover: '#5b21b6',
      primarySoft: '#f2ecfd',
      primaryForeground: '#ffffff',
      link: '#6d28d9',
      background: '#f6f4fb',
      sidebar: '#f0edf8',
      border: '#e4dff2',
      borderStrong: '#d4cbe9',
      secondary: '#efebf7',
    },
    dark: {
      brand: '#9061f9',
      brandAccent: '#a78bfa',
      primary: '#b392fb',
      primaryHover: '#cab4fc',
      primarySoft: '#2b1e4d',
      primaryForeground: '#120a24',
      link: '#cab4fc',
      background: '#100e16',
      sidebar: '#15121e',
      border: '#2a243d',
      borderStrong: '#393152',
      secondary: '#1f1a2e',
    },
  },
};

export function getSchoolTheme(schoolId?: string, customHex?: string): SchoolThemeDef {
  const key = (schoolId || 'hust').toLowerCase();
  const base = SCHOOL_THEMES[key] || SCHOOL_THEMES.custom;
  if (customHex && hexToRgb(customHex)) {
    const generated = buildPaletteFromHex(customHex);
    return {
      ...base,
      swatchHex: customHex,
      light: generated.light,
      dark: generated.dark,
    };
  }
  return base;
}

function buildFaviconDataUrl(brandHex: string, shortText: string): string {
  const safeText = shortText
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase()
    .slice(0, 3) || 'TKB';
  const fontSize = safeText.length >= 3 ? 22 : safeText.length === 2 ? 28 : 34;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="${brandHex}"/><text x="32" y="34" font-family="system-ui,Arial,sans-serif" font-size="${fontSize}" font-weight="800" fill="#ffffff" text-anchor="middle" dominant-baseline="central">${safeText}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

export function applySchoolThemeToDocument(
  schoolId: string | undefined,
  mode: 'light' | 'dark',
  customHex?: string,
  shortName?: string,
  fullName?: string
): void {
  if (typeof document === 'undefined') return;
  const theme = getSchoolTheme(schoolId, customHex);
  const p = mode === 'dark' ? theme.dark : theme.light;
  const root = document.documentElement;

  root.dataset.school = theme.id;
  root.style.setProperty('--brand', p.brand);
  root.style.setProperty('--brand-accent', p.brandAccent);
  root.style.setProperty('--primary', p.primary);
  root.style.setProperty('--primary-hover', p.primaryHover);
  root.style.setProperty('--primary-soft', p.primarySoft);
  root.style.setProperty('--primary-foreground', p.primaryForeground);
  root.style.setProperty('--link', p.link);
  root.style.setProperty('--background', p.background);
  root.style.setProperty('--sidebar', p.sidebar);
  root.style.setProperty('--border', p.border);
  root.style.setProperty('--border-strong', p.borderStrong);
  root.style.setProperty('--secondary', p.secondary);

  const label = (shortName || theme.shortName || 'TKB').trim();
  const titleSuffix = fullName ? ` (${fullName})` : '';
  document.title = `TKB ${label} – Xếp thời khóa biểu thông minh`;

  let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!link) {
    link = document.createElement('link');
    link.rel = 'icon';
    link.type = 'image/svg+xml';
    document.head.appendChild(link);
  }
  link.href = buildFaviconDataUrl(p.brand, label);
  link.setAttribute('data-school', `${theme.id}${titleSuffix ? '' : ''}`);
}
