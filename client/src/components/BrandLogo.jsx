import { JAPTO_LOGO_SRC } from '../brandAssets';

export { JAPTO_LOGO_SRC };

export default function BrandLogo({
  className = 'h-20 w-20',
  imgClassName = 'h-full w-full object-contain',
  alt = 'Japto.in',
  rounded = true
}) {
  return (
    <div
      className={`${rounded ? 'rounded-2xl overflow-hidden bg-white border border-slate-200 shadow-sm' : ''} ${className}`}
    >
      <img src={JAPTO_LOGO_SRC} alt={alt} className={imgClassName} />
    </div>
  );
}
