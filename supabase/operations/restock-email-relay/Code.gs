// Standalone Apps Script, executed only by its owner. No web-app deployment.
function restockRequest_(action, fields) {
  const properties = PropertiesService.getScriptProperties();
  const endpoint = properties.getProperty('RESTOCK_WORKER_URL') || '';
  const token = properties.getProperty('RESTOCK_WORKER_TOKEN') || '';
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/functions\/v1\/restock-email$/.test(endpoint) || !/^[0-9a-f]{64}$/.test(token)) {
    throw new Error('Restock worker configuration is invalid');
  }
  const response = UrlFetchApp.fetch(endpoint, {
    method: 'post', contentType: 'application/json',
    headers: { 'x-restock-worker-token': token },
    payload: JSON.stringify(Object.assign({ action: action }, fields || {})),
    muteHttpExceptions: true, followRedirects: false, validateHttpsCertificates: true
  });
  if (response.getResponseCode() !== 200) throw new Error('Restock worker request failed');
  return JSON.parse(response.getContentText());
}

// Manual health check: no reservation, no mail.
function checkRestockEmailConnection() {
  try {
    if (restockRequest_('health').status !== 'ready') throw new Error('Not ready');
    console.log('Restock email connection ready');
  } catch (error) {
    throw new Error('Restock email connection failed');
  }
}

// Only fetch the public, fixed brand asset; never fetch URLs from a digest.
const RESTOCK_LOGO_URL_ = 'https://despensa-teal.vercel.app/icon-192.png';
const RESTOCK_LOGO_TAG_ = /<img src="https:\/\/[^"<>]+\/icon-192\.png" alt="" width="44" height="44" style="display:block;border:0;border-radius:10px">/;

function loadRestockLogo_() {
  try {
    const response = UrlFetchApp.fetch(RESTOCK_LOGO_URL_, {
      method: 'get', muteHttpExceptions: true, followRedirects: false, validateHttpsCertificates: true
    });
    if (response.getResponseCode() !== 200) return null;
    const blob = response.getBlob();
    if (blob.getContentType() !== 'image/png') return null;
    const bytes = blob.getBytes();
    const signature = [137, 80, 78, 71, 13, 10, 26, 10];
    if (bytes.length <= 8 || bytes.length > 262144 || !signature.every((byte, i) => (bytes[i] & 255) === byte)) return null;
    return blob.setName('vorratsmanager-logo.png');
  } catch (error) {
    // Branding is optional: never lose an alert because the image is unavailable.
    return null;
  }
}

// Install a single daily time-driven trigger only after the test smoke check.
function deliverRestockEmails() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    let logo; // Lazy, at most one image request per run (including failures).
    // Check quota before reserving: no pending alert is consumed when quota is exhausted.
    for (let i = 0; i < 10 && MailApp.getRemainingDailyQuota() > 0; i++) {
      const response = restockRequest_('claim');
      if (response.status === 'empty') return;
      if (response.status !== 'reserved') throw new Error('Unexpected claim response');
      const digest = response.digest;
      if (!digest || !/^[0-9a-f-]{36}$/i.test(digest.reservationId || '') ||
          typeof digest.email !== 'string' || !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(digest.email) ||
          typeof digest.subject !== 'string' || /[\r\n]/.test(digest.subject) ||
          typeof digest.body !== 'string' || digest.body.length > 50000) throw new Error('Invalid delivery');
      // The reservation is already committed. Never retry sendEmail, even if
      // MailApp throws or the acknowledgement is lost after sending.
      let outcome = 'uncertain';
      if (MailApp.getRemainingDailyQuota() <= 0) outcome = 'rejected';
      else {
        try {
          const mail = { to: digest.email, subject: digest.subject, body: digest.body, name: 'Vorratsmanager' };
          // Older workers and oversized digests can still deliver plain text.
          if (typeof digest.htmlBody === 'string' && digest.htmlBody.length > 0 && digest.htmlBody.length <= 80000) {
            mail.htmlBody = digest.htmlBody;
            if (RESTOCK_LOGO_TAG_.test(mail.htmlBody)) {
              if (logo === undefined) logo = loadRestockLogo_();
              if (logo) {
                mail.htmlBody = mail.htmlBody.replace(RESTOCK_LOGO_TAG_, tag => tag.replace(/src="[^"]+"/, 'src="cid:restockLogo"'));
                mail.inlineImages = { restockLogo: logo };
              } else {
                mail.htmlBody = mail.htmlBody.replace(RESTOCK_LOGO_TAG_, '');
              }
            }
          }
          MailApp.sendEmail(mail);
          outcome = 'sent';
        } catch (error) { /* Provider acceptance may be ambiguous. */ }
      }
      const receipt = restockRequest_('finish', { reservationId: digest.reservationId, outcome: outcome });
      if (receipt.status !== 'recorded' || !Number.isInteger(receipt.changed) || receipt.changed < 1 || outcome !== 'sent') {
        throw new Error('Restock delivery needs administrator review');
      }
    }
  } catch (error) {
    // Never log provider error bodies or personal information. A lost finish
    // leaves a reserved row; the next scheduled run cannot reclaim it.
    throw new Error('Restock email delivery stopped; review delivery ledger');
  } finally {
    lock.releaseLock();
  }
}
