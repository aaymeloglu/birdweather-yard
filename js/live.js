// Live detections: BirdWeather's ActionCable GraphQL subscription, with polling as a fallback.
import { CABLE_URL, DETECTION_FIELDS, fetchLatestDetections } from './api.js';

const POLL_MS = 60_000;

export function watchStation(stationId, onDetections, onStatus = () => {}) {
  let ws = null;
  let pollTimer = null;
  let retryTimer = null;
  let stopped = false;
  let attempts = 0;

  const poll = async () => {
    try {
      onDetections(await fetchLatestDetections(stationId, 20));
    } catch (e) {
      console.warn('poll failed', e);
    }
  };

  const startPolling = () => {
    if (!pollTimer) pollTimer = setInterval(poll, POLL_MS);
  };

  const connect = () => {
    if (stopped) return;
    const identifier = JSON.stringify({ channel: 'GraphqlChannel', channelId: Math.random().toString(16).slice(2) });
    const query = `subscription($ids: [ID!]) { newDetection(stationIds: $ids) { detection { ${DETECTION_FIELDS} } } }`;
    try {
      ws = new WebSocket(CABLE_URL, ['actioncable-v1-json']);
    } catch {
      onStatus('polling');
      return;
    }
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (msg.type === 'ping' || msg.type === 'welcome') return;
      if (msg.type === 'confirm_subscription') {
        ws.send(JSON.stringify({
          command: 'message', identifier,
          data: JSON.stringify({ query, variables: { ids: [stationId] }, action: 'execute' }),
        }));
        return;
      }
      const result = msg.message?.result;
      if (result?.errors?.length) {
        console.warn('live feed rejected the subscription', result.errors);
        onStatus('polling');
        stopped = true;
        ws.close();
        return;
      }
      // The first result (empty data) is the server accepting the subscription.
      if (result && !result.data?.newDetection) {
        attempts = 0;
        onStatus('live');
        return;
      }
      const det = result?.data?.newDetection?.detection;
      if (det) onDetections([det]);
    };
    ws.onopen = () => ws.send(JSON.stringify({ command: 'subscribe', identifier }));
    ws.onclose = () => {
      if (stopped) return;
      onStatus('polling');
      attempts += 1;
      retryTimer = setTimeout(connect, Math.min(300_000, 5_000 * 2 ** attempts));
    };
    ws.onerror = () => ws.close();
  };

  // Poll regardless: it also covers detections that land while the socket reconnects.
  startPolling();
  connect();

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') poll();
  });

  return () => {
    stopped = true;
    clearInterval(pollTimer);
    clearTimeout(retryTimer);
    ws?.close();
  };
}
