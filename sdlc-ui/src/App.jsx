import { useMemo } from 'react'
import { usePipelineFeed } from './hooks/usePipelineFeed'

const defaultWsUrl = () => {
  const fromEnv = import.meta.env.VITE_PIPELINE_WS
  if (fromEnv) return fromEnv
  const host = typeof window !== 'undefined' ? window.location.hostname : 'localhost'
  return `ws://${host}:8000/ws/pipeline`
}

function ConnectionPill({ connection }) {
  const label =
    connection === 'open'
      ? 'Live'
      : connection === 'connecting'
        ? 'Connecting…'
        : connection === 'error'
          ? 'Connection error'
          : connection === 'closed'
            ? 'Disconnected'
            : 'Idle'

  const colors =
    connection === 'open'
      ? 'bg-emerald-500/15 text-emerald-200 ring-emerald-500/40'
      : connection === 'connecting'
        ? 'bg-amber-500/15 text-amber-100 ring-amber-500/35'
        : 'bg-rose-500/15 text-rose-100 ring-rose-500/35'

  return (
    <span
      className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset ${colors}`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${connection === 'open' ? 'animate-pulse bg-emerald-400' : 'bg-current opacity-70'}`}
        aria-hidden
      />
      {label}
    </span>
  )
}

function formatDuration(ms) {
  if (ms == null || Number.isNaN(ms)) return null
  if (ms < 1000) return `${ms} ms`
  return `${(ms / 1000).toFixed(1)} s`
}

function StepRow({ step }) {
  const { phase, title, caption, durationMs } = step
  const icon =
    phase === 'active' ? (
      <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-sky-400/30 border-t-sky-400" />
    ) : phase === 'ok' ? (
      <span className="text-emerald-400" aria-hidden>
        ✓
      </span>
    ) : phase === 'fail' ? (
      <span className="text-rose-400" aria-hidden>
        ✕
      </span>
    ) : (
      <span className="text-slate-500" aria-hidden>
        ○
      </span>
    )

  return (
    <li className="grid grid-cols-[auto_1fr_auto] items-start gap-3 border-b border-white/5 py-3 last:border-0">
      <div className="pt-0.5">{icon}</div>
      <div>
        <p className="font-medium text-slate-100">{title}</p>
        {caption ? (
          <p className="mt-0.5 text-sm leading-relaxed text-slate-400">{caption}</p>
        ) : null}
      </div>
      {phase !== 'active' && formatDuration(durationMs) ? (
        <span className="tabular-nums text-xs text-slate-500">{formatDuration(durationMs)}</span>
      ) : (
        <span />
      )}
    </li>
  )
}

function RunCard({ run }) {
  const statusStyles = useMemo(() => {
    if (run.status === 'failed')
      return 'from-rose-950/40 to-slate-900/80 ring-rose-500/20'
    if (run.status === 'ignored')
      return 'from-amber-950/30 to-slate-900/80 ring-amber-500/15'
    if (run.status === 'success')
      return 'from-emerald-950/25 to-slate-900/80 ring-emerald-500/15'
    return 'from-slate-800/60 to-slate-900/80 ring-white/10'
  }, [run.status])

  const banner =
    run.status === 'failed'
      ? 'This run stopped because something went wrong. Share this screen with engineering.'
      : run.status === 'ignored'
        ? 'Jira told us to skip this ticket (for example, wrong workflow status). Nothing was changed.'
        : run.status === 'success'
          ? run.finalMessage ||
            'The automation finished. Review the pull request and test results in GitHub.'
          : 'Steps update here in real time while the automation works.'

  const steps = run.stepOrder.map((id) => run.steps[id]).filter(Boolean)

  return (
    <article
      className={`rounded-2xl bg-gradient-to-br p-6 ring-1 ${statusStyles} shadow-xl shadow-black/20`}
    >
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-white/10 pb-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
            Ticket
          </p>
          <h2 className="text-xl font-semibold tracking-tight text-white">{run.ticketKey}</h2>
          <p className="mt-1 font-mono text-xs text-slate-500">{run.runId}</p>
        </div>
        <div className="text-right text-xs text-slate-400">
          {run.testsPassed != null && (
            <p className="mb-1">
              Tests:{' '}
              <span className={run.testsPassed ? 'text-emerald-300' : 'text-amber-200'}>
                {run.testsPassed ? 'passing' : 'needs attention'}
              </span>
            </p>
          )}
          {run.pullRequestUrl ? (
            <a
              href={run.pullRequestUrl}
              target="_blank"
              rel="noreferrer"
              className="font-medium text-sky-400 underline decoration-sky-400/30 underline-offset-2 hover:decoration-sky-400"
            >
              Open pull request
            </a>
          ) : null}
        </div>
      </header>

      <p className="mt-4 text-sm leading-relaxed text-slate-300">{banner}</p>
      {run.error ? (
        <p className="mt-2 rounded-lg bg-rose-950/40 px-3 py-2 text-sm text-rose-100 ring-1 ring-rose-500/20">
          {run.error}
        </p>
      ) : null}
      {run.ignoredReason ? (
        <p className="mt-2 rounded-lg bg-amber-950/30 px-3 py-2 text-sm text-amber-100 ring-1 ring-amber-500/20">
          Reason: {run.ignoredReason}
        </p>
      ) : null}

      <section className="mt-6">
        <h3 className="text-sm font-semibold text-slate-200">What happened</h3>
        <ol className="mt-1 divide-y divide-white/5 rounded-xl bg-black/20 px-4">
          {steps.length === 0 ? (
            <li className="py-8 text-center text-sm text-slate-500">
              Waiting for the first step…
            </li>
          ) : (
            steps.map((s) => <StepRow key={s.stepId} step={s} />)
          )}
        </ol>
      </section>

      {run.notes.length > 0 && (
        <section className="mt-6">
          <h3 className="text-sm font-semibold text-slate-200">Updates</h3>
          <ul className="mt-2 space-y-2">
            {run.notes.map((n, i) => (
              <li
                key={`${n.ts}-${i}`}
                className="rounded-lg bg-white/5 px-3 py-2 text-sm text-slate-300"
              >
                {n.message}
              </li>
            ))}
          </ul>
        </section>
      )}

      {run.artifacts.length > 0 && (
        <section className="mt-6">
          <h3 className="text-sm font-semibold text-slate-200">Artifacts & links</h3>
          <ul className="mt-2 space-y-2">
            {run.artifacts.map((a, i) => (
              <li
                key={`${a.ts}-${i}`}
                className="flex flex-col gap-1 rounded-lg bg-white/5 px-3 py-2 text-sm"
              >
                <span className="font-medium text-slate-200">{a.label}</span>
                {a.url ? (
                  <a
                    href={a.url}
                    target="_blank"
                    rel="noreferrer"
                    className="break-all text-sky-400 hover:underline"
                  >
                    {a.url}
                  </a>
                ) : null}
                {a.path ? (
                  <code className="break-all text-xs text-slate-400">{a.path}</code>
                ) : null}
                {a.branch ? (
                  <span className="text-xs text-slate-500">Branch: {a.branch}</span>
                ) : null}
                {a.items?.length ? (
                  <ul className="mt-1 max-h-32 overflow-y-auto font-mono text-xs text-slate-400">
                    {a.items.map((item, j) => (
                      <li key={j}>{item}</li>
                    ))}
                  </ul>
                ) : null}
                {a.truncated ? (
                  <span className="text-xs text-slate-500">(list truncated)</span>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      )}
    </article>
  )
}

export default function App() {
  const wsUrl = useMemo(defaultWsUrl, [])
  const { connection, orderedRuns } = usePipelineFeed(wsUrl)

  return (
    <div className="min-h-screen bg-slate-950 bg-[radial-gradient(ellipse_120%_80%_at_50%_-20%,rgba(56,189,248,0.12),transparent)] text-slate-200">
      <div className="mx-auto max-w-3xl px-4 py-10 md:px-6 md:py-14">
        <header className="mb-10 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-white md:text-3xl">
              SDLC automation
            </h1>
            <p className="mt-2 max-w-xl text-sm leading-relaxed text-slate-400">
              A calm, live view of what the agent is doing—tickets, steps, files, and links—so
              anyone on the team can follow along without reading server logs.
            </p>
          </div>
          <ConnectionPill connection={connection} />
        </header>

        {connection === 'error' || connection === 'closed' ? (
          <div
            className="mb-8 rounded-xl border border-amber-500/25 bg-amber-950/20 px-4 py-3 text-sm text-amber-100"
            role="status"
          >
            <strong className="font-medium">Not connected.</strong> Start the automation API (
            <code className="rounded bg-black/30 px-1">sdlc-automation</code> on port 3000) and
            ensure <code className="rounded bg-black/30 px-1">VITE_PIPELINE_WS</code> points to
            <code className="ml-1 rounded bg-black/30 px-1">{wsUrl}</code>
          </div>
        ) : null}

        {orderedRuns.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/10 bg-slate-900/40 px-6 py-16 text-center">
            <p className="text-slate-300">No runs yet.</p>
            <p className="mt-2 text-sm text-slate-500">
              When Jira calls the webhook, or you trigger a run, activity will show up here in real
              time.
            </p>
          </div>
        ) : (
          <ul className="space-y-8">
            {orderedRuns.map((run) => (
              <li key={run.runId}>
                <RunCard run={run} />
              </li>
            ))}
          </ul>
        )}

        <footer className="mt-16 text-center text-xs text-slate-600">
          WebSocket feed · same <span className="font-mono">runId</span> as the Jira webhook
          response
        </footer>
      </div>
    </div>
  )
}
