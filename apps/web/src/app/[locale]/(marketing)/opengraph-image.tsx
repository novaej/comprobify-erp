import { ImageResponse } from 'next/og';
import { getTranslations } from 'next-intl/server';

// The picture a shared link shows (WhatsApp, LinkedIn…), for the public pages below this one.
export const alt = 'Comprobify';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

// The dark theme's background, text and primary (packages/ui globals.css), in hex for satori.
const BACKGROUND = '#1a212c';
const TEXT = '#d5dbe3';
const PRIMARY = '#62b8ac';

const LOGOMARK = `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">` +
    `<path d="M 88 30 A 32 32 0 1 0 88 90" stroke="${TEXT}" stroke-width="16" fill="none" stroke-linecap="round"/>` +
    `<path d="M 104 28 L 58 58 L 74 58 L 52 100 L 78 64 L 62 64 Z" fill="${PRIMARY}" stroke="${BACKGROUND}" stroke-width="6" stroke-linejoin="round" paint-order="stroke fill"/>` +
    `</svg>`,
)}`;

export default async function OpenGraphImage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'landing.hero' });
  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        padding: '80px',
        background: BACKGROUND,
        color: TEXT,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '28px' }}>
        {/* The logomark (components/logo.tsx), as an image: satori drew only half of it inline. */}
        {/* eslint-disable-next-line @next/next/no-img-element -- satori draws img, not next/image */}
        <img src={LOGOMARK} width={112} height={112} alt="" />
        <div style={{ fontSize: 84, letterSpacing: '-0.02em' }}>Comprobify</div>
      </div>
      <div style={{ marginTop: '48px', fontSize: 52, lineHeight: 1.2 }}>{t('title')}</div>
      <div style={{ marginTop: '28px', fontSize: 30, color: PRIMARY }}>comprobify.com</div>
    </div>,
    size,
  );
}
