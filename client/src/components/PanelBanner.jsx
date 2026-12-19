import { useEffect, useState } from 'react';
import { getPublicBanners } from '../services/api';
import BannerFrame from './BannerFrame';

export default function PanelBanner({ audience, className = '' }) {
  const [banner, setBanner] = useState(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await getPublicBanners({ active: '1', audience });
        if (!alive) return;
        const list = Array.isArray(res?.data) ? res.data : [];
        setBanner(list[0] || null);
      } catch {
        if (alive) setBanner(null);
      }
    })();
    return () => {
      alive = false;
    };
  }, [audience]);

  if (!banner?.imageUrl) return null;

  return (
    <BannerFrame
      imageUrl={banner.imageUrl}
      title={banner.title}
      linkUrl={banner.linkUrl}
      width={banner.width}
      height={banner.height}
      textPosition={banner.textPosition}
      imageFit={banner.imageFit}
      textColor={banner.textColor}
      textBackground={banner.textBackground}
      textBackgroundOn={banner.textBackgroundOn}
      fontSize={banner.fontSize}
      fontStyle={banner.fontStyle}
      fontFamily={banner.fontFamily}
      fontWeight={banner.fontWeight}
      borderRadius={banner.borderRadius}
      borderWidth={banner.borderWidth}
      borderColor={banner.borderColor}
      className={className}
    />
  );
}
