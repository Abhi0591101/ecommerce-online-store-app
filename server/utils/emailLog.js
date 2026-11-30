/**
 * Structured SMTP / email logs for PM2 (timestamp + technical detail).
 */

const stamp = () => new Date().toISOString();

const summarizeErr = (err) => {
  if (!err) return { message: 'Unknown error' };
  return {
    message: err.message || String(err),
    code: err.code || err.errno || undefined,
    command: err.command || undefined,
    response: err.response || undefined,
    responseCode: err.responseCode || undefined,
    syscall: err.syscall || undefined,
    address: err.address || undefined,
    port: err.port || undefined,
    hostname: err.hostname || undefined
  };
};

const logEmailAttempt = ({ kind, to, host, port, provider, from }) => {
  console.log(
    `[EMAIL ${stamp()}] ATTEMPT kind=${kind} to=${to || '—'} from=${from || '—'} smtp=${host || '—'}:${port || '—'} provider=${provider || '—'}`
  );
};

const logEmailOk = ({ kind, to, host, port, messageId, response }) => {
  console.log(
    `[EMAIL ${stamp()}] SUCCESS kind=${kind} to=${to || '—'} smtp=${host || '—'}:${port || '—'} messageId=${messageId || '—'} response=${response || '—'}`
  );
};

const logEmailFail = ({ kind, to, host, port, provider, err, extra }) => {
  const detail = summarizeErr(err);
  console.error(
    `[EMAIL ${stamp()}] FAILED kind=${kind} to=${to || '—'} smtp=${host || '—'}:${port || '—'} provider=${provider || '—'}`,
    JSON.stringify({ ...detail, ...(extra || {}) })
  );
};

module.exports = {
  stamp,
  summarizeErr,
  logEmailAttempt,
  logEmailOk,
  logEmailFail
};
