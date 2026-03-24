import { useCallback, useEffect, useRef, useState } from 'react';

function emptyRun(runId, ticketKey) {
  return {
    runId,
    ticketKey: ticketKey || '—',
    status: 'live',
    startedAt: null,
    endedAt: null,
    steps: {},
    stepOrder: [],
    artifacts: [],
    notes: [],
    finalMessage: null,
    pullRequestUrl: null,
    error: null,
    testsPassed: null,
    ignoredReason: null,
  };
}

function mergeEvent(prev, data) {
  const runId = data.runId;
  if (!runId) return prev;

  const existing = prev[runId] || emptyRun(runId, data.ticketKey);
  const ticketKey = data.ticketKey || existing.ticketKey;
  let next = { ...existing, ticketKey };

  switch (data.type) {
    case 'webhook:received':
      next.startedAt = next.startedAt ?? data.ts;
      break;
    case 'pipeline:start':
      next.startedAt = next.startedAt ?? data.ts;
      next.status = 'live';
      break;
    case 'step:start': {
      const { stepId, title, caption } = data;
      if (!stepId) break;
      const steps = { ...next.steps };
      if (!next.stepOrder.includes(stepId)) {
        next.stepOrder = [...next.stepOrder, stepId];
      }
      steps[stepId] = {
        stepId,
        title: title || stepId,
        caption: caption || '',
        phase: 'active',
        durationMs: undefined,
      };
      next.steps = steps;
      break;
    }
    case 'step:end': {
      const { stepId, ok, durationMs } = data;
      if (!stepId) break;
      const steps = { ...next.steps };
      const prevStep = steps[stepId] || { stepId, title: stepId, caption: '' };
      steps[stepId] = {
        ...prevStep,
        phase: ok ? 'ok' : 'fail',
        durationMs,
      };
      next.steps = steps;
      break;
    }
    case 'artifact': {
      next.artifacts = [
        ...next.artifacts,
        {
          ts: data.ts,
          kind: data.kind,
          label: data.label,
          path: data.path,
          url: data.url,
          branch: data.branch,
          items: data.items,
          truncated: data.truncated,
        },
      ];
      break;
    }
    case 'note': {
      next.notes = [
        ...next.notes,
        { ts: data.ts, message: data.message, variant: data.variant || 'info' },
      ];
      break;
    }
    case 'pipeline:end': {
      next.endedAt = data.ts;
      if (data.ignored) {
        next.status = 'ignored';
        next.ignoredReason = data.reason || 'ignored';
      } else if (data.ok === false) {
        next.status = 'failed';
        next.error = data.message || data.error || 'Run failed';
      } else {
        next.status = 'success';
        next.testsPassed = data.testsPassed;
      }
      next.finalMessage = data.message || null;
      next.pullRequestUrl = data.pullRequestUrl || next.pullRequestUrl;
      break;
    }
    default:
      break;
  }

  return { ...prev, [runId]: next };
}

export function usePipelineFeed(wsUrl) {
  const [connection, setConnection] = useState('idle');
  const [runsById, setRunsById] = useState({});
  const [runOrder, setRunOrder] = useState([]);
  const wsRef = useRef(null);

  const rememberRun = useCallback((runId) => {
    if (!runId) return;
    setRunOrder((prev) => (prev.includes(runId) ? prev : [runId, ...prev]));
  }, []);

  useEffect(() => {
    let stopped = false;
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;
    setConnection('connecting');

    ws.onopen = () => {
      if (!stopped) setConnection('open');
    };
    ws.onclose = () => {
      if (!stopped) setConnection('closed');
    };
    ws.onerror = () => {
      if (!stopped) setConnection('error');
    };

    ws.onmessage = (ev) => {
      try {
        const data = JSON.parse(ev.data);
        if (data.runId) rememberRun(data.runId);
        if (data.type !== 'connection:ready') {
          setRunsById((prev) => mergeEvent(prev, data));
        }
      } catch {
        /* ignore */
      }
    };

    return () => {
      stopped = true;
      ws.close();
      wsRef.current = null;
    };
  }, [wsUrl, rememberRun]);

  const orderedRuns = runOrder.map((id) => runsById[id]).filter(Boolean);

  return { connection, runsById, orderedRuns };
}
