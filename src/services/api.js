import { isEventVisible, unassignedGoalNotice } from './eventVisibility.js';

// =========================
// API CONFIGURATION — Python FastAPI backend only
// =========================
const API_BASE = (import.meta.env?.VITE_API_BASE_URL || `http://${window.location.hostname}:8001`).replace(/\/$/, '');

export const ApiConstants = {
  base: API_BASE,
  // Upload & processing
  uploadVideo: `${API_BASE}/api/processing/submit-file`,
  // Match data
  getAllMatches: `${API_BASE}/api/matches`,
  getMatchSummary: `${API_BASE}/api/matches`,
  // Auth
  signUp: `${API_BASE}/api/users/register`,
  signIn: `${API_BASE}/api/users/login`,
};

// =========================
// UPLOAD VIDEO
// =========================
export const uploadVideo = (file, onProgress, signal) => new Promise((resolve, reject) => {
  const form = new FormData();
  const files = Array.isArray(file) ? file : [file];
  let uploadUrl = ApiConstants.uploadVideo;
  let fieldName = 'video';
  if (files.length > 1) {
    uploadUrl = API_BASE + '/api/batches';
    fieldName = 'videos';
  }
  for (const video of files) {
    form.append(fieldName, video);
  }
  const user = JSON.parse(localStorage.getItem('user') || 'null');
  if (user?.userId) form.append('user_id', user.userId);
  const xhr = new XMLHttpRequest();
  xhr.open('POST', uploadUrl);
  const abort = () => xhr.abort();
  xhr.upload.onprogress = event => {
    if (event.lengthComputable) onProgress?.(event.loaded / event.total);
  };
  xhr.onload = () => {
    let data;
    try {
      data = JSON.parse(xhr.responseText);
    } catch {
      reject(new Error('Invalid upload response from the backend.'));
      return;
    }
    if (xhr.status < 200 || xhr.status >= 300) {
      const message = typeof data.detail === 'string' ? data.detail : 'Upload failed.';
      reject(new Error(message));
      return;
    }
    if (!data.job_id && !data.batch_id) {
      reject(new Error('The backend did not return an analysis ID.'));
      return;
    }
    resolve(data);
  };
  xhr.onerror = () => reject(new Error('Upload failed. Check the backend connection.'));
  xhr.onabort = () => reject(new DOMException('Upload cancelled', 'AbortError'));
  xhr.onloadend = () => signal?.removeEventListener('abort', abort);
  if (signal?.aborted) { reject(new DOMException('Upload cancelled', 'AbortError')); return; }
  signal?.addEventListener('abort', abort, { once: true });
  xhr.send(form);
});

// =========================
// RUN AI MODEL
// =========================
async function requestJson(path, options = {}) {
  const response = await fetch(API_BASE + path, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = data.detail;
    throw new Error(Array.isArray(detail) ? detail.map(item => item.msg).join('; ') : detail || 'Backend request failed (' + response.status + ').');
  }
  return data;
}
export const getJobStatus = (jobId, signal) => requestJson('/api/processing/status/' + encodeURIComponent(jobId), { signal });
export const getJobResult = async (jobId, signal) => {
  const data = await requestJson('/api/processing/result/' + encodeURIComponent(jobId), { signal });
  if (!data.result) throw new Error('The backend returned no analysis result.');
  return data.result;
};
export const confirmTeams = (jobId, names) => requestJson('/api/processing/confirm-teams/' + encodeURIComponent(jobId), {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(names),
});

// =========================
// FETCH ALL MATCHES
// =========================
async function loadMatchCard(match) {
  const summary = await requestJson('/api/matches/' + encodeURIComponent(match.matchId));
  const scoresInTeamOrder = [];
  for (const team of summary.teams || []) {
    const score = summary.play?.find(row => row.teamId === team.teamId);
    if (score) scoresInTeamOrder.push(score);
  }
  return {
    ...match,
    ...summary,
    play: scoresInTeamOrder,
    eventCount: (summary.events || []).filter(isEventVisible).length,
  };
}

export async function fetchAllMatches() {
  const matches = await requestJson('/api/matches');
  // Load the cards together so one slow match does not delay the next request.
  return Promise.all(matches.map(loadMatchCard));
}

// =========================
// FETCH MATCH SUMMARY BY ID
// =========================
export const fetchMatchSummary = async (matchId) => {
  try {
    const response = await fetch(`${ApiConstants.getMatchSummary}/${matchId}`);
    if (response.ok) {
      return await response.json();
    }
    return null;
  } catch (e) {
    console.error('Error fetching match summary:', e);
    return null;
  }
};

// =========================
// FETCH LATEST MATCH
// =========================
export const fetchLatestMatch = async () => {
  const matches = await requestJson('/api/matches');
  return matches.length ? fetchMatchSummary(matches[0].matchId) : null;
};

// =========================
// RESOLVE VIDEO URL UTILITY
// =========================
export const resolveVideoUrl = (rawPath) => {
  if (!rawPath) return '';
  let clean = String(rawPath).replace(/\\/g, '/');
  if (clean.startsWith('http://') || clean.startsWith('https://')) return clean;
  if (!clean.startsWith('/')) clean = '/' + clean;
  return `${API_BASE}${clean}`;
};

// =========================
// FETCH ALL HIGHLIGHTS
// =========================
function highlightPlayerLabel(event) {
  if (event.candidatePlayerName && event.identityUnconfirmed) {
    return `#${event.jerseyNumber} ${event.candidatePlayerName} (unconfirmed)`;
  }
  if (event.playerName) {
    if (event.jerseyNumber == null) return event.playerName;
    return `#${event.jerseyNumber} ${event.playerName}`;
  }
  const detectedName = event.detectedPlayerName || event.detected_player_name || event.Event_name;
  if (detectedName) return detectedName;
  if (event.jerseyNumber) return '#' + event.jerseyNumber;
  return 'Player';
}

export const fetchHighlights = async (matchId) => {
  try {
    const summaries = matchId ? [await fetchMatchSummary(matchId)] : await fetchAllMatches();
    return summaries.filter(Boolean).flatMap((summary) =>
      (summary.events || [])
        .filter((e) => e.clipFileLocation || e.video_path || e.VideoPath)
        .map((e, idx) => ({
          id: e.eventId || e.E_id || idx + 1,
          matchId: summary.match?.matchId || summary.matchId,
          time: e.timeSec ? `${Math.floor(e.timeSec / 60)}:${Math.floor(e.timeSec % 60).toString().padStart(2, '0')}` : '0:00',
          type: (e.eventType || e.type || 'Event').replace(/_/g, ' '),
          player: highlightPlayerLabel(e),
          title: e.eventName || `${(e.eventType || 'Event').toUpperCase()} - ${e.teamName || 'Match'}`,
          team: e.teamName || '',
          description: e.description || `${e.eventType || 'Event'} detected by AI`,
          videoPath: resolveVideoUrl(e.clipFileLocation || e.video_path || e.VideoPath),
          teamHome: summary.teams?.[0]?.teamName || 'Team 1',
          teamAway: summary.teams?.[1]?.teamName || 'Team 2',
          scoreNotice: unassignedGoalNotice(summary),
          scoreHome: summary.play?.find(play => play.teamId === summary.teams?.[0]?.teamId)?.score ?? 0,
          scoreAway: summary.play?.find(play => play.teamId === summary.teams?.[1]?.teamId)?.score ?? 0,
        }))
    );
  } catch (e) {
    console.error('Error fetching highlights:', e);
    return [];
  }
};

// =========================
// FETCH HIGHLIGHTS FOR A MATCH
// =========================
export const fetchMatchHighlights = (matchId) => fetchHighlights(matchId);

// =========================
// AUTH — SIGN UP
// =========================
export const signUp = async (userData) => {
  try {
    const response = await fetch(ApiConstants.signUp, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(userData),
    });
    return response;
  } catch (e) {
    console.error('Error signing up:', e);
    throw e;
  }
};

// =========================
// AUTH — SIGN IN
// =========================
export const signIn = async (credentials) => {
  try {
    const response = await fetch(ApiConstants.signIn, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(credentials),
    });
    return response;
  } catch (e) {
    console.error('Error signing in:', e);
    throw e;
  }
};

export const backendRequest = requestJson;
