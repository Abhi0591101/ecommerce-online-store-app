import { externalUrl } from '../utils/externalUrl';

const FONT_STACK = {
  arial: 'Arial, Helvetica, sans-serif',
  georgia: 'Georgia, serif',
  times: '"Times New Roman", Times, serif',
  verdana: 'Verdana, Geneva, sans-serif',
  trebuchet: '"Trebuchet MS", sans-serif',
  courier: '"Courier New", Courier, monospace'
};

const TEXT_PLACE = {
  'top-left': 'items-start justify-start text-left',
  top: 'items-start justify-center text-center',
  'top-right': 'items-start justify-end text-right',
  left: 'items-center justify-start text-left',
  center: 'items-center justify-center text-center',
  right: 'items-center justify-end text-right',
  'bottom-left': 'items-end justify-start text-left',
  bottom: 'items-end justify-center text-center',
  'bottom-right': 'items-end justify-end text-right'
};

export default function BannerFrame({
  imageUrl,
  title = '',
  linkUrl = '',
  width = 0,
  height = 0,
  textPosition = 'center',
  imageFit = 'contain',
  textColor = '#ffffff',
  textBackground = '#0f172a',
  textBackgroundOn = true,
  fontSize = 20,
  fontStyle = 'normal',
  fontFamily = 'arial',
  fontWeight = '800',
  borderRadius = 24,
  borderWidth = 1,
  borderColor = '#e2e8f0',
  className = ''
}) {
  if (!imageUrl) return null;
  const href = externalUrl(linkUrl);
  const fit = imageFit === 'cover' ? 'cover' : 'contain';
  const place = TEXT_PLACE[textPosition] || TEXT_PLACE.center;
  const fixedHeight = Number(height) > 0 ? Math.round(Number(height)) : 0;
  const lockedHeight = fit === 'cover' || fixedHeight > 0;
  const box = {
    width: Number(width) > 0 ? `min(100%, ${Math.round(Number(width))}px)` : '100%',
    maxWidth: '100%',
    height: lockedHeight ? `${fixedHeight || 220}px` : 'auto',
    borderRadius: `${Math.min(80, Math.max(0, Number(borderRadius) || 0))}px`,
    borderWidth: `${Math.min(20, Math.max(0, Number(borderWidth) || 0))}px`,
    borderStyle: 'solid',
    borderColor: borderColor || '#e2e8f0'
  };
  const frame = (
    <div className={`relative w-full ${lockedHeight ? 'h-full' : ''}`}>
      <img
        src={imageUrl}
        alt={title || 'Banner'}
        className={
          lockedHeight
            ? `block h-full w-full ${fit === 'cover' ? 'object-cover' : 'object-contain'}`
            : 'block h-auto w-full'
        }
      />
      {title ? (
        <div className={`pointer-events-none absolute inset-0 flex p-4 sm:p-6 ${place}`}>
          <p
            className="max-w-[85%] rounded-xl px-3 py-2 leading-tight"
            style={{
              color: textColor || '#ffffff',
              background: textBackgroundOn === false ? 'transparent' : textBackground || '#0f172a',
              fontSize: `${Math.min(72, Math.max(12, Number(fontSize) || 20))}px`,
              fontStyle: fontStyle === 'italic' ? 'italic' : 'normal',
              fontFamily: FONT_STACK[fontFamily] || FONT_STACK.arial,
              fontWeight: fontWeight || '800'
            }}
          >
            {title}
          </p>
        </div>
      ) : null}
    </div>
  );

  return (
    <div className={`mb-4 overflow-hidden bg-slate-100 ${className}`} style={box}>
      {href ? (
        <a href={href} target="_blank" rel="noreferrer" className="block h-full w-full">
          {frame}
        </a>
      ) : (
        frame
      )}
    </div>
  );
}
