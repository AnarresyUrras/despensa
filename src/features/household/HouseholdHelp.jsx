import { useId, useRef, useState } from 'react';
import { Button } from '../../components/ui/Button.jsx';
import { useAppLocale } from '../../i18n/appLocale.js';
import './householdHelp.css';

// Only a fixed, localized blank template is copied. This component takes no
// household, account, receipt or diagnostics data and does not send anything.
export function HouseholdHelp({ t: translator }) {
  const { t } = useAppLocale(translator);
  const headingId = useId();
  const templateId = useId();
  const area = useRef(null);
  const request = useRef(0);
  const [feedback, setFeedback] = useState(null);
  const template = t('support.feedbackTemplate');
  const status = feedback?.template === template ? feedback.status : null;

  async function copyTemplate() {
    const current = ++request.current;
    setFeedback({ template, status: 'pending' });
    let copied = false;
    try {
      await navigator.clipboard.writeText(template);
      copied = true;
    } catch {
      // Manual copying must remain available, including offline browsers.
    }
    if (request.current !== current) return;
    setFeedback({ template, status: copied ? 'copied' : 'manual' });
    if (!copied && area.current?.value === template) {
      area.current.focus();
      area.current.select();
    }
  }

  return (
    <section className="card household-settings household-help" aria-labelledby={headingId}>
      <h2 id={headingId}>{t('support.heading')}</h2>
      <p>{t('support.guide')}</p>
      <details>
        <summary>{t('support.tips')}</summary>
        <ul>
          <li>{t('support.receipt')}</li>
          <li>{t('support.sync')}</li>
          <li>{t('support.prices')}</li>
        </ul>
      </details>
      <details>
        <summary>{t('support.feedback')}</summary>
        <p>{t('support.feedbackPrivacy')}</p>
        <p>{t('support.feedbackChannel')}</p>
        <label htmlFor={templateId}>{t('support.feedbackLabel')}</label>
        <textarea id={templateId} ref={area} readOnly rows={7} value={template}/>
        <Button variant="secondary" pending={status === 'pending'} onClick={() => void copyTemplate()}>
          {t('support.copy')}
        </Button>
        {status === 'copied' && <p role="status">{t('support.copied')}</p>}
        {status === 'manual' && <p role="status">{t('support.copyFailed')}</p>}
      </details>
    </section>
  );
}
