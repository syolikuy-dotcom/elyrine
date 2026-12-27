/*
  ERINE-AI • ELYRINE
  HTTP runtime & status server for AI Studio (port 3000, 0.0.0.0)
*/

import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { fork } from 'child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));

function scanPlugins() {
  const pluginsDir = path.join(__dirname, 'plugins');
  const categories = {};
  let total = 0;

  if (!fs.existsSync(pluginsDir)) return { total, categories };

  for (const entry of fs.readdirSync(pluginsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const catDir = path.join(pluginsDir, entry.name);
    const files = fs.readdirSync(catDir).filter((f) => f.endsWith('.js'));
    if (files.length > 0) {
      categories[entry.name] = files.length;
      total += files.length;
    }
  }
  return { total, categories };
}

function readPairingFromConfig() {
  try {
    const raw = fs.readFileSync(path.join(__dirname, 'config.js'), 'utf8');
    const match = raw.match(/global\.pairing\s*=\s*['"]([^'"]*)['"]/);
    return match ? match[1].trim() : '';
  } catch {
    return '';
  }
}

function hasSessionFile() {
  return fs.existsSync(path.join(__dirname, 'sessions', 'erine.sqlite'));
}

const botState = {
  status: 'standby',
  pid: null,
  startedAt: null,
  lastExitCode: null,
  lastLogs: []
};

function pushLog(line) {
  const trimmed = String(line).trim();
  if (!trimmed) return;
  botState.lastLogs.push(`[${new Date().toISOString()}] ${trimmed}`);
  if (botState.lastLogs.length > 40) botState.lastLogs.shift();
}

let botChild = null;

function shouldAutoStartBot() {
  if (process.env.START_BOT === 'true' || process.env.START_BOT === '1') return true;
  if (hasSessionFile()) return true;
  const pairingDigits = readPairingFromConfig().replace(/\D/g, '');
  return pairingDigits.length >= 8;
}

function startBotProcess() {
  if (botChild) return;
  botState.status = 'starting';
  botState.startedAt = new Date().toISOString();
  pushLog('Starting WhatsApp bot worker (main.js)...');

  try {
    botChild = fork(path.join(__dirname, 'main.js'), [], {
      cwd: __dirname,
      stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
      env: { ...process.env }
    });
    botState.pid = botChild.pid;
    botState.status = 'running';

    botChild.stdout?.on('data', (chunk) => {
      for (const line of chunk.toString().split('\n')) pushLog(line);
    });
    botChild.stderr?.on('data', (chunk) => {
      for (const line of chunk.toString().split('\n')) pushLog(line);
    });
    botChild.on('exit', (code) => {
      botState.lastExitCode = code;
      botState.status = code === 0 ? 'stopped' : 'exited';
      botState.pid = null;
      botChild = null;
      pushLog(`Bot worker exited with code ${code}`);
    });
  } catch (err) {
    botState.status = 'error';
    pushLog(`Failed to spawn bot worker: ${err.message}`);
  }
}

function readBotMode() {
  try {
    const dbPath = path.join(__dirname, 'database.json');
    if (!fs.existsSync(dbPath)) return 'private';
    const data = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
    const entries = Object.values(data?.settings || {});
    if (!entries.length) return 'private';
    return entries.some((s) => s && s.public === true) ? 'public' : 'private';
  } catch {
    return 'private';
  }
}

function getStatusPayload() {
  const plugins = scanPlugins();
  const pairingConfigured = readPairingFromConfig().replace(/\D/g, '').length >= 8;
  return {
    name: pkg.name,
    version: pkg.version,
    description: pkg.description,
    node: process.version,
    uptimeSec: Math.floor(process.uptime()),
    memoryMB: Math.round(process.memoryUsage().rss / 1024 / 1024),
    sessionPresent: hasSessionFile(),
    pairingConfigured,
    botMode: readBotMode(),
    bot: {
      status: botState.status,
      pid: botState.pid,
      startedAt: botState.startedAt,
      lastExitCode: botState.lastExitCode
    },
    plugins,
    logs: botState.lastLogs.slice(-15)
  };
}

function renderHtml(status) {
  const catRows = Object.entries(status.plugins.categories)
    .sort((a, b) => b[1] - a[1])
    .map(([name, count]) => `<tr><td><code>${escapeHtml(name)}</code></td><td style="text-align:right">${count}</td></tr>`)
    .join('');

  const logsHtml = status.logs.length
    ? status.logs.map((l) => escapeHtml(l)).join('\n')
    : 'Bot is in standby mode. Configure a valid WhatsApp pairing number in config.js or set START_BOT=true to launch the WhatsApp socket.';

  const badgeColor = status.bot.status === 'running' ? '#16a34a' : '#ca8a04';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>ERINE-AI • ELYRINE (v${escapeHtml(status.version)})</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; max-width: 820px; margin: 2rem auto; padding: 0 1rem; color: #111827; background: #f9fafb; line-height: 1.5; }
    .card { background: #fff; border: 1px solid #e5e7eb; border-radius: 8px; padding: 1.25rem; margin-bottom: 1rem; }
    h1 { margin: 0 0 0.25rem 0; font-size: 1.5rem; }
    .badge { display: inline-block; padding: 0.15rem 0.55rem; border-radius: 4px; font-size: 0.8rem; font-weight: 600; color: #fff; background: ${badgeColor}; text-transform: uppercase; }
    .meta { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 0.75rem; margin-top: 1rem; }
    .stat { background: #f3f4f6; border-radius: 6px; padding: 0.65rem 0.8rem; }
    .stat-label { font-size: 0.75rem; color: #6b7280; }
    .stat-value { font-size: 1.1rem; font-weight: 600; }
    table { width: 100%; border-collapse: collapse; font-size: 0.9rem; }
    th, td { padding: 0.4rem 0.5rem; border-bottom: 1px solid #e5e7eb; text-align: left; }
    pre { background: #111827; color: #e5e7eb; padding: 0.85rem; border-radius: 6px; overflow-x: auto; font-size: 0.8rem; max-height: 260px; }
    code { background: #f3f4f6; padding: 0.1rem 0.3rem; border-radius: 4px; font-size: 0.85em; }
    .grid-cats { columns: 2; column-gap: 1.5rem; }
    @media (max-width: 600px) { .grid-cats { columns: 1; } }
  </style>
</head>
<body>
  <div class="card">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:1rem;flex-wrap:wrap;">
      <div>
        <h1>ERINE-AI • ELYRINE</h1>
        <div style="color:#4b5563;font-size:0.9rem;">${escapeHtml(status.description || 'WhatsApp Multi-Device Bot')}</div>
      </div>
      <span class="badge">${escapeHtml(status.bot.status)}</span>
    </div>
    <div class="meta">
      <div class="stat"><div class="stat-label">Version</div><div class="stat-value">v${escapeHtml(status.version)}</div></div>
      <div class="stat"><div class="stat-label">Plugins</div><div class="stat-value">${status.plugins.total}</div></div>
      <div class="stat"><div class="stat-label">Runtime</div><div class="stat-value">${escapeHtml(status.node)}</div></div>
      <div class="stat"><div class="stat-label">Memory / Uptime</div><div class="stat-value">${status.memoryMB} MB · ${status.uptimeSec}s</div></div>
    </div>
  </div>

  <div class="card">
    <h2 style="margin-top:0;font-size:1.1rem;">Bot Status & Pairing</h2>
    <p style="margin:0.25rem 0;">
      <strong>Session SQLite:</strong> ${status.sessionPresent ? 'Found' : 'Not initialized yet'} &nbsp;|&nbsp;
      <strong>Pairing Number:</strong> ${status.pairingConfigured ? 'Configured' : 'Placeholder (<code>config.js</code>)'}
    </p>
    <p style="margin:0.5rem 0 0 0;font-size:0.85rem;color:#4b5563;">
      To connect to WhatsApp, set a valid international number in <code>global.pairing</code> inside <code>config.js</code> (or run <code>npm run bot</code> directly for terminal QR/pairing). API endpoints: <code>GET /health</code>, <code>GET /api/status</code>.
    </p>
  </div>

  <div class="card">
    <h2 style="margin-top:0;font-size:1.1rem;">Plugin Categories (${Object.keys(status.plugins.categories).length})</h2>
    <div class="grid-cats">
      <table>
        <thead><tr><th>Category</th><th style="text-align:right">Files</th></tr></thead>
        <tbody>${catRows}</tbody>
      </table>
    </div>
  </div>

  <div class="card">
    <h2 style="margin-top:0;font-size:1.1rem;">Recent Logs</h2>
    <pre>${logsHtml}</pre>
  </div>
</body>
</html>`;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const server = http.createServer((req, res) => {
  const url = (req.url || '/').split('?')[0];

  if (url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, status: botState.status }));
    return;
  }

  if (url === '/api/status') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(getStatusPayload(), null, 2));
    return;
  }

  if (url === '/' || url === '/index.html') {
    const html = renderHtml(getStatusPayload());
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'Not found' }));
});

server.listen(PORT, HOST, () => {
  console.log(`[ERINE-AI] HTTP status server listening on http://${HOST}:${PORT}`);
  if (shouldAutoStartBot()) {
    startBotProcess();
  } else {
    pushLog('Standby: global.pairing is still a placeholder and no session file exists.');
    console.log('[ERINE-AI] Standby mode — set global.pairing in config.js or START_BOT=true to launch WhatsApp socket.');
  }
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    if (botChild) botChild.kill(sig);
    server.close(() => process.exit(0));
  });
}
