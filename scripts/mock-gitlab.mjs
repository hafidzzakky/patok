// A tiny stand-in for a self-hosted GitLab's OAuth endpoints, for trying the real
// "Masuk dengan GitLab" flow locally (`make dev-oauth`). Never use it anywhere shared:
// it signs in whoever types a username.
import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'

const PORT = Number(process.env.MOCK_GITLAB_PORT ?? 9999)
const codes = new Map() // code -> username
const tokens = new Map() // access token -> username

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

  // 3. Who is this token? (called by the Patok server)
  if (url.pathname === '/api/v4/user') {
    const user = tokens.get((req.headers.authorization ?? '').replace(/^Bearer /, ''))
    res.writeHead(user ? 200 : 401, { 'Content-Type': 'application/json' })
    return res.end(JSON.stringify(user ? { username: user, name: user, state: 'active', avatar_url: '' } : { message: '401 Unauthorized' }))
  }

  res.writeHead(404)
  res.end()
}).listen(PORT, () => console.log(`mock gitlab: http://localhost:${PORT}`))

function readForm(req, done) {
  let body = ''
  req.on('data', (c) => (body += c))
  req.on('end', () => done(new URLSearchParams(body)))
}
