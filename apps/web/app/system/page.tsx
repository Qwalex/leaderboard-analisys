import { ago, stamp } from "@/lib/format";
import { overviewCounts, recentJobs } from "@/lib/queries";

type QueueCounts = { waiting?: number; active?: number; delayed?: number; failed?: number };
type WorkerStatus = {
  queues: { heavy: QueueCounts; live: QueueCounts };
  watchlist: number;
  now: string;
};

async function workerStatus(): Promise<WorkerStatus | null> {
  const base = process.env.WORKER_URL ?? "http://localhost:9464";
  try {
    const response = await fetch(`${base}/status`, { cache: "no-store" });
    if (!response.ok) return null;
    return (await response.json()) as WorkerStatus;
  } catch {
    return null;
  }
}

function depth(queue?: QueueCounts) {
  if (!queue) return "—";
  return String((queue.waiting ?? 0) + (queue.delayed ?? 0) + (queue.active ?? 0));
}

export default async function SystemPage() {
  const [jobs, counts, status] = await Promise.all([recentJobs(), overviewCounts(), workerStatus()]);
  const latest = new Map<string, (typeof jobs)[number]>();
  for (const job of jobs) {
    if (!latest.has(job.job)) latest.set(job.job, job);
  }

  return (
    <>
      <header className="page-head">
        <div>
          <h1>Система</h1>
          <p className="lede">
            Свежесть прогонов, глубина очередей и ошибки API. Метрики Prometheus смотрит Grafana на порту 3001
            (admin / admin). Дашборд открыт на порту 3010.
          </p>
        </div>
      </header>
      <section className="stats">
        <article className="stat">
          <span>Кандидаты / профили</span>
          <strong>
            {counts.traders} / {counts.enriched}
          </strong>
        </article>
        <article className="stat">
          <span>Наблюдение</span>
          <strong>{status?.watchlist ?? counts.watched}</strong>
        </article>
        <article className="stat">
          <span>Очередь тяжёлых задач</span>
          <strong>{depth(status?.queues.heavy)}</strong>
        </article>
        <article className="stat">
          <span>Очередь live</span>
          <strong>{depth(status?.queues.live)}</strong>
        </article>
      </section>
      {!status ? <p className="panel muted">Воркер сейчас не отвечает на {process.env.WORKER_URL ?? "http://localhost:9464"}.</p> : null}
      <section className="panel">
        <header className="panel-head">
          <h2>Последние прогоны</h2>
          {status?.queues.heavy.failed || status?.queues.live.failed ? (
            <span className="pill down">есть failed в очереди</span>
          ) : (
            <span className="pill">очереди живы</span>
          )}
        </header>
        {jobs.length === 0 ? (
          <p className="muted">Прогонов ещё не было.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Задача</th>
                  <th>Статус</th>
                  <th>Старт</th>
                  <th>Конец</th>
                  <th>Строк</th>
                  <th>Ошибка</th>
                </tr>
              </thead>
              <tbody>
                {jobs.map((job) => (
                  <tr key={job.id}>
                    <td>{job.job}</td>
                    <td className={job.status === "success" ? "up" : job.status === "error" ? "down" : ""}>{job.status}</td>
                    <td className="num">{ago(job.startedAt)}</td>
                    <td className="num">{stamp(job.finishedAt)}</td>
                    <td className="num">{job.rowCount ?? "—"}</td>
                    <td>{job.error ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section className="panel">
        <header className="panel-head">
          <h2>Свежесть по типам</h2>
        </header>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Задача</th>
                <th>Последний статус</th>
                <th>Когда</th>
              </tr>
            </thead>
            <tbody>
              {[...latest.values()].map((job) => (
                <tr key={job.job}>
                  <td>{job.job}</td>
                  <td className={job.status === "success" ? "up" : "down"}>{job.status}</td>
                  <td className="num">{stamp(job.finishedAt ?? job.startedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
