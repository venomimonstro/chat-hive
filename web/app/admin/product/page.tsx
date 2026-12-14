'use client';
import { AdminNav } from '../AdminNav';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Surface } from '../../../components/ui';
import { BetaReadiness, getAdminPrincipal, getBetaReadiness, getProductMetrics, ProductMetrics } from '../../../lib/admin';

const WINDOWS = [7, 30, 90] as const;

function percent(part: number, total: number) {
  if (!total) return '—';
  return `${Math.round((part / total) * 1000) / 10}%`;
}

export default function ProductAdminPage() {
  const router = useRouter();
  const [roles, setRoles] = useState<string[]>([]);
  const [days, setDays] = useState<7 | 30 | 90>(7);
  const [metrics, setMetrics] = useState<ProductMetrics | null>(null);
  const [readiness, setReadiness] = useState<BetaReadiness | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  async function load(windowDays: 7 | 30 | 90) {
    setLoading(true);
    setError('');
    try {
      const principal = await getAdminPrincipal();
      if (!principal) { router.replace('/'); return; }
      if (!principal.roles.includes('owner')) { router.replace(principal.roles.includes('security') ? '/admin/security' : '/admin/moderation'); return; }
      setRoles(principal.roles);
      const [productMetrics, betaReadiness] = await Promise.all([
        getProductMetrics(windowDays),
        getBetaReadiness()
      ]);
      setMetrics(productMetrics);
      setReadiness(betaReadiness);
    } catch (err) {
      if (err instanceof Error && err.message === 'Authentication required') { router.replace('/login'); return; }
      setError(err instanceof Error ? err.message : 'Не удалось загрузить продуктовые метрики');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(days); }, [days]);

  const cards = useMemo(() => {
    if (!metrics) return [];
    return [
      ['Регистрации', metrics.registrations, 'новые аккаунты'],
      ['Заполнили профиль', metrics.onboarding_completed, percent(metrics.onboarding_completed, metrics.registrations)],
      ['Первое сообщение', metrics.first_message_users, percent(metrics.first_message_users, metrics.registrations)],
      ['Активные', metrics.active_users, 'уникальные пользователи'],
    ] as const;
  }, [metrics]);

  return (
    <main className="adminShell">
      <AdminNav roles={roles}/>

      <section className="adminContent">
        <header className="adminHeader"><button className="adminRefresh" onClick={()=>window.location.reload()}>Обновить</button>
          <div><span>ОБЗОР</span><h1>Аудитория и активность</h1></div>
          <strong>{days}д</strong>
        </header>

        <div className="adminSecurityFilters" aria-label="Период">
          {WINDOWS.map((value) => (
            <button key={value} className={days === value ? 'isActive' : ''} disabled={loading} onClick={() => setDays(value)}>
              {value} дней
            </button>
          ))}
        </div>

        {loading ? <p className="adminState">Считаем метрики…</p> : null}
        {error ? <p className="adminError" role="alert">{error}</p> : null}

        {readiness ? (
          <section className={`adminReadiness ${readiness.internal_ready ? 'isReady' : 'isBlocked'}`}>
            <Surface>
              <div className="adminReadinessHeader">
                <div><span>ПРОВЕРКА ПЕРЕД ЗАПУСКОМ</span><h2>{readiness.internal_ready ? 'Внутренние проверки пройдены' : 'Запуск заблокирован'}</h2></div>
                <strong>{readiness.internal_ready ? 'В норме' : 'Требует внимания'}</strong>
              </div>
              <div className="adminReadinessGrid">
                <div><span>Без passkey</span><strong>{readiness.privileged_without_passkey}</strong></div>
                <div><span>Важные оповещения</span><strong>{readiness.open_high_critical_alerts}</strong></div>
                <div><span>Срочные жалобы</span><strong>{readiness.open_critical_cases}</strong></div>
                <div><span>Функции на паузе</span><strong>{(readiness.disabled_features ?? []).length}</strong></div>
              </div>
              {(readiness.disabled_features ?? []).length ? <p>Приостановлено: {readiness.disabled_features.join(', ')}</p> : null}
              <p>До запуска нужны {readiness.external_required.map(key => key === 'independent_pentest' ? 'независимая проверка безопасности' : key === 'legal_compliance_signoff' ? 'юридическое заключение' : key).join(' и ')}.</p>
            </Surface>
          </section>
        ) : null}

        {metrics ? (
          <>
            <section className="adminProductGrid">
              {cards.map(([title, value, note]) => (
                <Surface className="adminMetric adminProductMetric" key={title}>
                  <span>{title}</span>
                  <strong>{value}</strong>
                  <small>{note}</small>
                </Surface>
              ))}
            </section>

            <section className="adminProductRetention">
              <Surface className="adminSecurityTop">
                <span>ВОЗВРАЩАЕМОСТЬ</span>
                <h2>D1</h2>
                <strong>{percent(metrics.d1_retained, metrics.d1_eligible)}</strong>
                <p>{metrics.d1_retained} из {metrics.d1_eligible} пользователей вернулись на следующий день.</p>
              </Surface>
              <Surface className="adminSecurityTop">
                <span>ВОЗВРАЩАЕМОСТЬ</span>
                <h2>D7</h2>
                <strong>{percent(metrics.d7_retained, metrics.d7_eligible)}</strong>
                <p>{metrics.d7_retained} из {metrics.d7_eligible} пользователей активны на 7-й день.</p>
              </Surface>
            </section>

            <section className="adminProductFunnel">
              <Surface>
                <span>РЕГИСТРАЦИЯ</span>
                <h2>Путь до регистрации</h2>
                <dl>
                  <div><dt>Просмотры</dt><dd>{metrics.public_views}</dd></div>
                  <div><dt>Начали вход</dt><dd>{metrics.login_starts} · {percent(metrics.login_starts, metrics.public_views)}</dd></div>
                  <div><dt>Завершили регистрацию</dt><dd>{metrics.signup_completed_events} · {percent(metrics.signup_completed_events, metrics.login_starts)}</dd></div>
                </dl>
              </Surface>
              <Surface>
                <span>МОДЕРАЦИЯ</span>
                <h2>Открытые жалобы</h2>
                <strong className="adminProductBig">{metrics.open_moderation_cases}</strong>
                <p>Включая жалобы, которые уже взяты в работу.</p>
              </Surface>
            </section>

          </>
        ) : null}
      </section>
    </main>
  );
}
