// Email-safe version of the semantic tokens in src/styles/design-tokens.css.
// Tables and inline styles are intentional: email clients do not run the app CSS.
const colors = {
  primary: '#244e3d', canvas: '#f8f9f5', surface: '#ffffff',
  text: '#203d2e', muted: '#617064', divider: '#dce4da',
  selected: '#dcebdd', hover: '#eaf1e7', warning: '#805817'
};
const bodyFont = "'DM Sans',system-ui,Arial,Helvetica,sans-serif";
const headingFont = 'Manrope,system-ui,Arial,Helvetica,sans-serif';
const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);
const table = 'role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"';

// Only receives validated, normalized values from the authenticated worker.
export function renderRestockEmail(items, appUrl) {
  const link = escapeHtml(appUrl);
  const logo = escapeHtml(new URL('/icon-192.png', appUrl).href);
  const cards = items.map(item => {
    const urgent = item.reason === 'threshold';
    const status = urgent ? 'Jetzt' : 'In Kürze';
    return `<tr><td style="padding:0 0 12px">
<table ${table} style="border:1px solid ${colors.divider};border-radius:16px;background:${colors.surface}"><tr><td style="padding:16px;overflow-wrap:anywhere;word-break:break-word">
<div style="font:700 20px/1.3 ${headingFont};color:${colors.text}">${escapeHtml(item.name)}</div>
<div style="font-size:15px;color:${colors.muted};padding:4px 0 12px">${escapeHtml(item.stockLabel)} · Bestand</div>
<table ${table} style="background:${colors.hover};border-radius:10px"><tr>
<td width="50%" valign="top" style="padding:12px;border-right:1px solid ${colors.divider};font-size:13px;color:${colors.muted}">Reicht noch<br><strong style="font-size:18px;color:${colors.primary}">${escapeHtml(item.remainingLabel)}</strong></td>
<td width="50%" valign="top" style="padding:12px;font-size:13px;color:${colors.muted}">Nachkauf empfohlen<br><strong style="font-size:18px;color:${urgent ? colors.warning : colors.primary}">${status}</strong></td>
</tr></table></td></tr></table></td></tr>`;
  }).join('');
  const intro = items.length === 1 ? 'Dieses Produkt solltest du bald nachkaufen.' : 'Diese Produkte solltest du bald nachkaufen.';
  return `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body style="margin:0;padding:0;background:${colors.canvas};color:${colors.text};font:16px/1.5 ${bodyFont}">
<table ${table} bgcolor="${colors.canvas}" style="background:${colors.canvas};font:16px/1.5 ${bodyFont}"><tr><td align="center" style="padding:24px 12px">
<table ${table} style="max-width:600px;background:${colors.surface};border:1px solid ${colors.divider};border-radius:22px;text-align:left">
<tr><td bgcolor="${colors.selected}" style="padding:20px;border-radius:22px 22px 0 0;background:${colors.selected}">
<table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr><td style="padding-right:12px"><img src="${logo}" alt="" width="44" height="44" style="display:block;border:0;border-radius:10px"></td><td style="font:800 22px/1.2 ${headingFont};color:${colors.primary}">Vorratsmanager</td></tr></table>
</td></tr><tr><td style="padding:24px 16px">
<h1 style="margin:0 0 12px;font:800 30px/1.2 ${headingFont};color:${colors.primary}">Nachkaufhinweis</h1>
<p style="margin:0 0 20px;color:${colors.text}">${intro}</p>
<table ${table}>${cards}</table>
<table ${table} style="margin:8px 0 20px"><tr><td align="center" bgcolor="${colors.primary}" style="background:${colors.primary};border-radius:10px"><a href="${link}" style="display:block;padding:14px 12px;color:#ffffff;font:700 16px/1.5 ${bodyFont};text-decoration:none">Vorratsmanager öffnen</a></td></tr></table>
<p style="border-top:1px solid ${colors.divider};margin:0;padding:16px 0 0;color:${colors.muted};font-size:13px;line-height:1.5">E-Mail-Hinweise kannst du in den Einstellungen deaktivieren.</p>
</td></tr></table></td></tr></table></body></html>`;
}
