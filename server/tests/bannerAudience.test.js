const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizeBannerAudience,
  parseBannerAudience,
  bannerVisibleTo
} = require('../utils/bannerAudience');
const { buildBannerMail } = require('../utils/bannerEmail');
const { parseBannerSchedule, normalizeImageFit, normalizeTextPosition, normalizeTextStyle } = require('../utils/externalUrl');

describe('banner audience', () => {
  it('keeps old banners on the storefront only', () => {
    assert.equal(bannerVisibleTo({}, 'storefront'), true);
    assert.equal(bannerVisibleTo({}, 'seller'), false);
    assert.equal(normalizeBannerAudience('unknown'), 'storefront');
  });

  it('shows a selected user type and all-panel banners', () => {
    assert.equal(bannerVisibleTo({ audience: 'seller' }, 'seller'), true);
    assert.equal(bannerVisibleTo({ audience: 'seller' }, 'admin'), false);
    assert.equal(bannerVisibleTo({ audience: 'all' }, 'delivery'), true);
    assert.equal(bannerVisibleTo({ audience: 'all' }, 'storefront'), true);
  });

  it('requires an explicit user type when a banner is created', () => {
    assert.equal(parseBannerAudience(''), '');
    assert.equal(parseBannerAudience('seller'), 'seller');
  });

  it('builds a banner email with escaped title, image and link', () => {
    const mail = buildBannerMail({
      title: 'Sale <today>',
      emailSubject: 'Offer <week>',
      emailContent: 'Use code A&B',
      imageUrl: 'https://cdn.example.com/banner.jpg',
      linkUrl: 'https://japto.in/offer'
    });
    assert.equal(mail.subject, 'Offer <week>');
    assert.match(mail.html, /Sale &lt;today&gt;/);
    assert.match(mail.html, /Use code A&amp;B/);
    assert.match(mail.html, /https:\/\/cdn.example.com\/banner.jpg/);
    assert.match(mail.html, /https:\/\/japto.in\/offer/);
    assert.match(mail.html, /background-size:contain/);
    assert.equal(mail.html.includes('<today>'), false);
  });

  it('requires both banner dates and keeps the end day', () => {
    assert.equal(parseBannerSchedule('', '2026-12-20').error, 'Start date and end date are required');
    assert.ok(parseBannerSchedule('2026-12-20', '2026-12-18').error);
    const ok = parseBannerSchedule('2026-12-18', '2026-12-18');
    assert.equal(ok.endDate.getUTCHours(), 23);
    assert.equal(normalizeImageFit('cover'), 'cover');
    assert.equal(normalizeImageFit(''), 'contain');
    assert.equal(normalizeTextPosition('right'), 'right');
    assert.equal(normalizeTextPosition('sideways'), 'center');
  });

  it('keeps banner text style inside safe choices', () => {
    const style = normalizeTextStyle({
      textColor: 'red',
      textBackground: '#112233',
      textBackgroundOn: false,
      fontSize: 200,
      fontStyle: 'italic',
      fontFamily: 'comic',
      fontWeight: '800'
    });
    assert.equal(style.textColor, '#ffffff');
    assert.equal(style.textBackground, '#112233');
    assert.equal(style.textBackgroundOn, false);
    assert.equal(style.fontSize, 72);
    assert.equal(style.fontStyle, 'italic');
    assert.equal(style.fontFamily, 'arial');
    assert.equal(style.fontWeight, '800');
  });
});

