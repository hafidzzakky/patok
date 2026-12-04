// A tiny stand-in for a self-hosted GitLab's OAuth endpoints, for trying the real
// "Masuk dengan GitLab" flow locally (`make dev-oauth`). Never use it anywhere shared:
// it signs in whoever types a username.
import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'

const PORT = Number(process.env.MOCK_GITLAB_PORT ?? 9999)
const codes = new Map() // code -> username
const tokens = new Map() // access token -> username

// A small directory of people and branches, so user and branch search can be tried locally.
const PEOPLE = ['andi', 'budi', 'citra', 'dimas', 'eka', 'fajar', 'gita', 'hana', 'irfan', 'joko', 'kartika', 'lead']
const BRANCHES = ['main', 'develop', 'release/2.14', 'release/2.15', 'feat/refund-flow', 'feat/promo-banner',
  'feat/onboarding-v2', 'feat/eva-ledger', 'fix/refund-timeout', 'fix/cart-total', 'chore/bump-deps']
const HUES = [95, 150, 200, 25, 45, 280, 330, 175]
const profile = (u) => ({
  username: u, name: u[0].toUpperCase() + u.slice(1), state: 'active', bot: false,
  avatar_url: `http://localhost:${PORT}/avatars/${u}.svg`,
})

const page = (body) => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>GitLab tiruan</title>
<style>body{font:16px system-ui;background:#fafafa;display:grid;place-items:center;min-height:100vh;margin:0}
form{background:#fff;border:1px solid #ddd;border-radius:12px;padding:28px;width:min(360px,90vw)}
h1{font-size:20px;margin:0 0 4px}p{color:#666;margin:0 0 20px;font-size:14px}
input,button{font:inherit;width:100%;box-sizing:border-box;padding:10px 12px;border-radius:8px}
input{border:1px solid #ccc;margin:6px 0 16px}button{background:#fc6d26;color:#fff;border:0;cursor:pointer}</style>${body}`

createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`)

  // 1. Sign-in + consent screen: pick which GitLab user to be.
  if (url.pathname === '/oauth/authorize' && req.method === 'GET') {
    const q = url.searchParams
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    return res.end(page(`<form method="post" action="/oauth/authorize">
      <h1>GitLab tiruan</h1><p>Lokal saja. Masuk sebagai user GitLab mana?</p>
      <label>Username<input name="username" value="andi" autofocus required pattern="[A-Za-z0-9_.\\-]+"></label>
      <input type="hidden" name="redirect_uri" value="${q.get('redirect_uri') ?? ''}">
      <input type="hidden" name="state" value="${q.get('state') ?? ''}">
      <button>Authorize Patok</button></form>`))
  }
  if (url.pathname === '/oauth/authorize' && req.method === 'POST') {
    return readForm(req, (f) => {
      const code = randomBytes(12).toString('hex')
      codes.set(code, f.get('username'))
      const back = new URL(f.get('redirect_uri'))
      back.searchParams.set('code', code)
      back.searchParams.set('state', f.get('state'))
      res.writeHead(302, { Location: back.toString() })
      res.end()
    })
  }

  // 2. Code -> access token (called by the Patok server).
  if (url.pathname === '/oauth/token' && req.method === 'POST') {
    return readForm(req, (f) => {
      const user = codes.get(f.get('code'))
      codes.delete(f.get('code'))
      res.writeHead(user ? 200 : 400, { 'Content-Type': 'application/json' })
      if (!user) return res.end(JSON.stringify({ error: 'invalid_grant' }))
      const token = randomBytes(16).toString('hex')
      tokens.set(token, user)
      res.end(JSON.stringify({ access_token: token, token_type: 'Bearer', expires_in: 7200 }))
    })
  }

  // Avatars: a coloured circle with initials per user.
  const av = url.pathname.match(/^\/avatars\/([\w.-]+)\.svg$/)
  if (av) {
    const u = av[1]
    const hue = HUES[[...u].reduce((h, ch) => h + ch.charCodeAt(0), 0) % HUES.length]
    res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'max-age=3600' })
    return res.end(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="hsl(${hue} 45% 45%)"/><text x="32" y="41" font-family="system-ui,sans-serif" font-size="26" font-weight="600" fill="#fff" text-anchor="middle">${u.slice(0, 2).toUpperCase()}</text></svg>`)
  }

  // 3. API calls made by the Patok server with a user's token.
  const who = tokens.get((req.headers.authorization ?? '').replace(/^Bearer /, ''))
  const json = (status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(body))
  }
  if (url.pathname.startsWith('/api/v4/') && !who) return json(401, { message: '401 Unauthorized' })
  if (url.pathname === '/api/v4/user') return json(200, profile(who))
  if (url.pathname === '/api/v4/users') {
    const q = (url.searchParams.get('search') ?? '').toLowerCase()
    return json(200, PEOPLE.filter((p) => p.includes(q)).slice(0, 12).map(profile))
  }
  if (/^\/api\/v4\/projects\/[^/]+\/repository\/branches$/.test(url.pathname)) {
    const q = (url.searchParams.get('search') ?? '').toLowerCase()
    return json(200, BRANCHES.filter((b) => b.includes(q)).map((name) => ({ name })))
  }

  res.writeHead(404)
  res.end()
}).listen(PORT, () => console.log(`mock gitlab: http://localhost:${PORT}`))

function readForm(req, done) {
  let body = ''
  req.on('data', (c) => (body += c))
  req.on('end', () => done(new URLSearchParams(body)))
}
