const Product = require('../models/Product');
const Category = require('../models/Category');

const siteUrl = () =>
  String(process.env.PUBLIC_APP_URL || process.env.CLIENT_ORIGIN || 'https://www.japto.in')
    .replace(/\/$/, '')
    .replace(/^http:\/\//, 'https://');

const escapeXml = (s) =>
  String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

const urlNode = (loc, { lastmod, changefreq = 'weekly', priority = '0.5' } = {}) => {
  const lm = lastmod ? `<lastmod>${new Date(lastmod).toISOString().slice(0, 10)}</lastmod>` : '';
  return `  <url>
    <loc>${escapeXml(loc)}</loc>
    ${lm}
    <changefreq>${changefreq}</changefreq>
    <priority>${priority}</priority>
  </url>`;
};

/** GET /robots.txt */
const robotsTxt = (req, res) => {
  const base = siteUrl();
  res.type('text/plain').send(
    `# Japto.in ecommerce robots
User-agent: *
Allow: /
Disallow: /api/
Disallow: /admin
Disallow: /seller
Disallow: /rider

Sitemap: ${base}/sitemap.xml
`
  );
};

/** GET /sitemap.xml — homepage + marketing + active products/categories */
const sitemapXml = async (req, res, next) => {
  try {
    const base = siteUrl();
    const urls = [
      urlNode(`${base}/`, { changefreq: 'daily', priority: '1.0' }),
      urlNode(`${base}/?view=franchise`, { changefreq: 'weekly', priority: '0.7' }),
      urlNode(`${base}/?view=seller-register`, { changefreq: 'weekly', priority: '0.7' })
    ];

    const [products, categories] = await Promise.all([
      Product.find({
        isActive: true,
        status: 'active',
        approvalStatus: 'approved'
      })
        .select('_id name updatedAt')
        .sort({ updatedAt: -1 })
        .limit(5000)
        .lean(),
      Category.find({ isActive: true })
        .select('_id name updatedAt')
        .limit(500)
        .lean()
        .catch(() => [])
    ]);

    for (const c of categories) {
      urls.push(
        urlNode(`${base}/?category=${c._id}`, {
          lastmod: c.updatedAt,
          changefreq: 'weekly',
          priority: '0.6'
        })
      );
    }

    for (const p of products) {
      urls.push(
        urlNode(`${base}/?product=${p._id}`, {
          lastmod: p.updatedAt,
          changefreq: 'daily',
          priority: '0.8'
        })
      );
    }

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join('\n')}
</urlset>`;

    res.type('application/xml').send(xml);
  } catch (err) {
    next(err);
  }
};

module.exports = { robotsTxt, sitemapXml, siteUrl };
