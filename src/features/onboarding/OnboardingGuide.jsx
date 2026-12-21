import { useId } from 'react';
import { CheckCircle2, Circle, X } from 'lucide-react';
import { Button, IconButton } from '../../components/ui/Button.jsx';
import { useAppLocale } from '../../i18n/appLocale.js';
import { ONBOARDING_STEPS, onboardingSummary } from './onboardingProgress.js';
import './onboarding.css';

const stepKey = (step, field) => 'onboarding.steps.' + step + '.' + field;

function Progress({ progress }) {
  const { t, formats } = useAppLocale();
  const { completed, skipped, total } = onboardingSummary(progress);
  const resolved = completed + skipped;
  const label = t('onboarding.progress', {
    resolved: formats.formatNumber(resolved), total: formats.formatNumber(total)
  });
  return (
    <div className="onboarding-progress">
      <progress value={resolved} max={total} aria-label={label}/>
      <p className="muted" role="status">{label} · {t('onboarding.completed', { count: completed })} · {t('onboarding.skipped', { count: skipped })}</p>
    </div>
  );
}

function PersistenceWarning({ failed }) {
  const { t } = useAppLocale();
  return failed ? <p role="alert" className="notice">{t('onboarding.storageFailed')}</p> : null;
}

export function OnboardingGuide({ guide, offer, disabled, onStart, onDismiss, onOpen, onSkip }) {
  const { t } = useAppLocale();
  const headingId = useId();
  if (!guide.key) return null;
  if (!['active', 'notStarted'].includes(guide.progress.status) || (guide.progress.status === 'notStarted' && !offer)) {
    return <PersistenceWarning failed={guide.persistFailed}/>;
  }
  const active = guide.progress.status === 'active';
  const welcome = offer === 'local' ? 'onboarding.welcome.local'
    : offer === 'joined' ? 'onboarding.welcome.joined'
    : 'onboarding.welcome.cloud';

  return (
    <section className="card onboarding-card" aria-labelledby={headingId}>
      <div className="onboarding-heading">
        <div>
          <h2 tabIndex={-1} data-onboarding-heading id={headingId}>{t('onboarding.heading')}</h2>
          <p>{t(active ? 'onboarding.description' : welcome)}</p>
        </div>
        <IconButton label={t('onboarding.dismiss')} disabled={disabled} onClick={onDismiss}>
          <X size={20} aria-hidden="true"/>
        </IconButton>
      </div>
      <PersistenceWarning failed={guide.persistFailed}/>
      {active ? <>
        <Progress progress={guide.progress}/>
        <ul className="onboarding-steps">
          {ONBOARDING_STEPS.map(step => {
            const status = guide.progress.steps[step];
            const title = t(stepKey(step, 'title'));
            return (
              <li key={step} data-step-status={status ?? 'pending'}>
                <div className="onboarding-step-copy">
                  {status === 'completed' ? <CheckCircle2 size={20} aria-hidden="true"/> : <Circle size={20} aria-hidden="true"/>}
                  <div>
                    <h3>{title}</h3>
                    <p>{status === 'completed' ? t('onboarding.state.completed')
                      : status === 'skipped' ? t('onboarding.state.skipped') : t(stepKey(step, 'description'))}</p>
                  </div>
                </div>
                <div className="onboarding-actions">
                  <Button variant="secondary" disabled={disabled} aria-label={t('onboarding.openStep', { title })}
                    onClick={() => onOpen(step)}>{t('onboarding.open')}</Button>
                  {!status && <Button variant="ghost" disabled={disabled} aria-label={t('onboarding.skipStep', { title })}
                    onClick={() => onSkip(step)}>{t('onboarding.skip')}</Button>}
                </div>
              </li>
            );
          })}
        </ul>
        <p className="muted">{t('onboarding.optional')}</p>
      </> : <div className="onboarding-actions">
        <Button disabled={disabled} onClick={onStart}>{t('onboarding.start')}</Button>
        <Button variant="secondary" disabled={disabled} onClick={onDismiss}>{t('onboarding.later')}</Button>
      </div>}
    </section>
  );
}

export function OnboardingSettings({ guide, disabled, onOpen, onRestart }) {
  const { t } = useAppLocale();
  const headingId = useId();
  if (!guide.key) return null;
  const status = guide.progress.status;
  return (
    <section className="card onboarding-card" aria-labelledby={headingId}>
      <h2 id={headingId}>{t('onboarding.heading')}</h2>
      <p>{t('onboarding.settingsDescription')}</p>
      <PersistenceWarning failed={guide.persistFailed}/>
      {status !== 'notStarted' && <Progress progress={guide.progress}/>}
      {status === 'finished' && <p role="status">{t('onboarding.finished')}</p>}
      <div className="onboarding-actions">
        {status !== 'finished' && <Button disabled={disabled} onClick={onOpen}>
          {t(status === 'notStarted' ? 'onboarding.start' : 'onboarding.resume')}
        </Button>}
        {status !== 'notStarted' && <Button variant="secondary" disabled={disabled} onClick={onRestart}>{t('onboarding.restart')}</Button>}
      </div>
    </section>
  );
}

export function OnboardingContext({ guide, disabled, hasStock, canAddStock, onComplete, onBack, onSkip }) {
  const { t } = useAppLocale();
  const headingId = useId();
  const step = guide.step;
  if (!guide.key || !step || !['active', 'finished'].includes(guide.progress.status)) return null;
  const completed = guide.progress.steps[step] === 'completed';
  const isProduct = step === 'firstProduct';
  return (
    <section className="card onboarding-context" aria-labelledby={headingId}>
      <h2 tabIndex={-1} data-onboarding-context-heading id={headingId}>{t(stepKey(step, 'title'))}</h2>
      <p>{t(completed ? 'onboarding.state.completed' : isProduct && !canAddStock
        ? 'onboarding.noLocation' : stepKey(step, 'description'))}</p>
      {guide.progress.status === 'finished' && <p role="status">{t('onboarding.finished')}</p>}
      <PersistenceWarning failed={guide.persistFailed}/>
      <div className="onboarding-actions">
        {!completed && guide.progress.status === 'active' && (!isProduct || hasStock) &&
          <Button disabled={disabled} onClick={onComplete}>{t(isProduct ? 'onboarding.reviewStock' : 'onboarding.reviewed')}</Button>}
        {!completed && guide.progress.status === 'active' &&
          <Button variant="ghost" disabled={disabled} onClick={onSkip}>{t('onboarding.skip')}</Button>}
        <Button variant="secondary" disabled={disabled} onClick={onBack}>{t('onboarding.back')}</Button>
      </div>
    </section>
  );
}
