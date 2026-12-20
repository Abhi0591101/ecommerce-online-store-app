import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isNoticePdf, noticeFileKind, splitNotice } from './noticeAttachments.js';

describe('notice attachments', () => {
  it('pulls the file out of an older notification body', () => {
    const split = splitNotice({
      body: 'dddd\n\nFiles:\nWhatsApp Image.jpeg: https://www.japto.in/api/media/notifications/photo.jpeg'
    });
    assert.equal(split.text, 'dddd');
    assert.equal(split.files.length, 1);
    assert.equal(split.files[0].name, 'WhatsApp Image.jpeg');
    assert.match(split.files[0].url, /\/api\/media\/notifications\/photo\.jpeg$/);
  });

  it('reads attachments saved on the notification', () => {
    const split = splitNotice({
      body: 'Please see the file',
      meta: { attachments: [{ url: '/api/media/notifications/list.csv', name: 'list.csv', mime: 'text/csv' }] }
    });
    assert.equal(split.text, 'Please see the file');
    assert.equal(split.files[0].name, 'list.csv');
  });

  it('does not repeat the same file from attachments and the body', () => {
    const split = splitNotice({
      body: 'dddd\n\nFiles:\nphoto.jpeg: https://www.japto.in/api/media/notifications/photo.jpeg',
      attachments: [{ url: '/api/media/notifications/photo.jpeg', name: 'photo.jpeg', mime: 'image/jpeg' }]
    });
    assert.equal(split.files.length, 1);
  });

  it('treats pdf attachments as documents with a short kind label', () => {
    assert.equal(isNoticePdf({ name: 'rates.pdf', mime: 'application/pdf' }), true);
    assert.equal(noticeFileKind({ name: 'rates.pdf' }), 'PDF');
    assert.equal(noticeFileKind({ name: 'list.csv', mime: 'text/csv' }), 'CSV');
  });
});
