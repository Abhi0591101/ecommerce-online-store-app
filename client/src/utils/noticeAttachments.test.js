import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { splitNotice } from './noticeAttachments.js';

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
});
