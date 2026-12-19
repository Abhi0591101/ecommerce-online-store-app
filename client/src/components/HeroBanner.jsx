import { useEffect, useState } from 'react';
import { resolveBrandLogo } from '../brandAssets';
import { getPublicBanners, getPublicSettings } from '../services/api';
import { externalUrl } from '../utils/externalUrl';

export default function HeroBanner({ location }) {
  const [settings, setSettings] = useState(null);
  const [banner, setBanner] = useState(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [s, b] = await Promise.all([
          getPublicSettings().catch(() => null),
          getPublicBanners({ active: '1', audience: 'storefront' }).catch(() => null)
        ]);
        if (!alive) return;
        setSettings(s?.data || null);
        const list = Array.isArray(b?.data) ? b.data : [];
        const city = location?.city || '';
        const match =
          list.find((x) => x.city && city && x.city.toLowerCase() === city.toLowerCase()) ||
          list.find((x) => !x.city) ||
          list[0];
        setBanner(match || null);
      } catch {
        /* keep defaults */
      }
    })();
    return () => {
      alive = false;
    };
  }, [location?.city]);

  const headline =
    settings?.homepageHeadline ||
    'Compare Nearby Stores • Local Delivery • Home Services';
  const sub =
    settings?.homepageSubtext ||
    `Comparing real-time prices across verified merchant stores in ${
      location?.area || location?.city || 'your neighborhood'
    }.`;
  const bg = banner?.imageUrl || settings?.bannerUrl;

  return (
    <div className="rounded-3xl p-5 md:p-6 text-white shadow-md flex flex-col md:flex-row items-center justify-between gap-4 mb-6 border border-slate-800 overflow-hidden relative bg-slate-900">
      <div
        className="absolute inset-0 bg-gradient-to-r from-slate-950 via-slate-900 to-slate-800"
        style={
          bg
            ? {
                backgroundImage: `linear-gradient(90deg, rgba(15,23,42,0.94), rgba(15,23,42,0.82)), url(${bg})`,
                backgroundSize: 'cover',
                backgroundPosition: 'center'
              }
            : undefined
        }
      />
      <div className="relative z-10">
        <div className="flex items-center gap-2 mb-2">
          <img
            src={resolveBrandLogo(settings?.logoUrl)}
            alt="Japto.in"
            className="h-20 w-20 md:h-24 md:w-24 rounded-2xl object-contain bg-white/95 border border-white/30 shadow-sm"
          />
          <span className="bg-emerald-700/80 backdrop-blur text-white text-[10px] font-extrabold uppercase px-2.5 py-0.5 rounded tracking-wider">
            {settings?.siteName || 'Japto.in'} · Lowest prices nearby
          </span>
        </div>
        <h2 className="text-xl md:text-2xl font-black mt-2 text-white">{banner?.title || headline}</h2>
        <p className="text-xs md:text-sm text-slate-100 mt-1">{banner?.text || sub}</p>
        {banner?.linkUrl ? (
          <a
            href={externalUrl(banner.linkUrl)}
            className="inline-block mt-3 text-xs font-bold text-emerald-300 underline"
            target="_blank"
            rel="noreferrer"
          >
            View offer →
          </a>
        ) : null}
      </div>

      {location?.area || location?.city ? (
        <div className="flex items-center gap-2.5 flex-shrink-0 relative z-10">
          <div className="bg-white/10 backdrop-blur px-4 py-2.5 rounded-2xl border border-white/20 text-center">
            <span className="text-xs font-bold text-amber-300 block">Delivering in</span>
            <span className="text-sm font-black">{location.area || location.city}</span>
          </div>
        </div>
      ) : null}
    </div>
  );
}
