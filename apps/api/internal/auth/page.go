package auth

import (
	"html/template"

	"github.com/gofiber/fiber/v2"
)

// Server-rendered pages for the sign-in flow (errors, cancelled sign-in). They are shown before the
// web app loads, so they carry their own small copy of the app's look: gradient field, ticket card,
// olive button, light and dark.
var pageTmpl = template.Must(template.New("page").Parse(`<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{{.Title}} · Patok</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 24 24%27 fill=%27none%27 stroke=%27%234f5a2b%27 stroke-width=%272.2%27 stroke-linecap=%27round%27 stroke-linejoin=%27round%27%3E%3Cpath d=%27M9 3v15%27/%3E%3Cpath d=%27M9 4h8.5l-2 3 2 3H9%27 fill=%27%234f5a2b%27 fill-opacity=%27.35%27/%3E%3Cpath d=%27m7 18 2 3 2-3%27/%3E%3Cpath d=%27M4 21h12%27/%3E%3C/svg%3E">
<style>
:root{--bg:#f4f2ea;--card:#fffefb;--ink:#23261c;--muted:#6b6e62;--line:rgba(35,38,28,.1);--primary:#4f5a2b;--on-primary:#fbfbf5;--tone:#b3261e;--tone-bg:rgba(179,38,30,.1);--sand:rgba(222,200,150,.75);--olive:rgba(79,90,43,.3)}
@media (prefers-color-scheme:dark){:root{--bg:#14150f;--card:#1d1f18;--ink:#ecede4;--muted:#a3a597;--line:rgba(236,237,228,.1);--primary:#9db070;--on-primary:#16180f;--tone:#ff8a80;--tone-bg:rgba(255,138,128,.12);--sand:rgba(222,200,150,.08);--olive:rgba(157,176,112,.18)}}
*{box-sizing:border-box}html,body{margin:0}
body{min-height:100vh;display:grid;place-items:center;padding:24px 16px;font:16px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--ink);background:var(--bg);
background-image:radial-gradient(48rem 34rem at 0 0,var(--olive),transparent 70%),radial-gradient(44rem 30rem at 100% 0,var(--sand),transparent 70%),radial-gradient(52rem 36rem at 0 100%,var(--olive),transparent 72%)}
.card{position:relative;width:min(26rem,100%);background:var(--card);border:1px solid var(--line);border-radius:18px;box-shadow:0 1px 0 rgba(255,255,255,.6) inset,0 40px 80px -36px var(--olive)}
.top{padding:28px 28px 24px}.bottom{padding:20px 28px 26px}
.brand{display:flex;align-items:center;gap:10px;font-weight:600;letter-spacing:-.01em}
.mark{display:grid;place-items:center;width:40px;height:40px;border-radius:12px;background:var(--primary);color:var(--on-primary)}
.icon{display:grid;place-items:center;width:44px;height:44px;border-radius:50%;margin-top:24px;background:var(--tone-bg);color:var(--tone)}
h1{margin:14px 0 6px;font-size:22px;line-height:1.25;letter-spacing:-.02em}
p{margin:0;color:var(--muted)}
.hint{margin-top:14px;padding:12px 14px;border-radius:10px;background:var(--line);color:var(--ink);font-size:14px}
.hint b{font-weight:600}
code{font:13px ui-monospace,SFMono-Regular,Menlo,monospace;word-break:break-all}
.rule{position:relative;border-top:1.5px dashed var(--line)}
.rule::before,.rule::after{content:"";position:absolute;top:-10px;width:20px;height:20px;border-radius:50%;background:var(--bg);box-shadow:inset 0 0 0 1px var(--line)}
.rule::before{left:-11px}.rule::after{right:-11px}
.btn{display:flex;align-items:center;justify-content:center;gap:8px;height:48px;border-radius:12px;background:var(--primary);color:var(--on-primary);font-weight:600;text-decoration:none;transition:transform .12s}
.btn:hover{transform:translateY(-1px)}.btn:active{transform:translateY(1px) scale(.985)}
.link{display:block;margin-top:12px;text-align:center;color:var(--muted);font-size:14px}
</style>
</head>
<body>
<main class="card" role="main">
  <div class="top">
    <div class="brand"><span class="mark"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 3v15"/><path d="M9 4h8.5l-2 3 2 3H9" fill="currentColor" fill-opacity=".18"/><path d="m7 18 2 3 2-3"/><path d="M4 21h12"/></svg></span>Patok</div>
    <div class="icon" aria-hidden="true"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5h.01"/></svg></div>
    <h1>{{.Title}}</h1>
    <p>{{.Message}}</p>
    {{if .Hint}}<div class="hint">{{.Hint}}</div>{{end}}
  </div>
  <div class="rule" aria-hidden="true"></div>
  <div class="bottom">
    <a class="btn" href="{{.Action}}">{{.ActionLabel}}</a>
    <a class="link" href="/">Kembali ke Patok</a>
  </div>
</main>
</body>
</html>`))

type page struct {
	Title, Message      string
	Hint                template.HTML
	Action, ActionLabel string
}

func renderPage(c *fiber.Ctx, status int, p page) error {
	if p.Action == "" {
		p.Action, p.ActionLabel = "/auth/login", "Masuk lagi dengan GitLab"
	}
	c.Status(status)
	c.Set(fiber.HeaderContentType, fiber.MIMETextHTMLCharsetUTF8)
	c.Set("Cache-Control", "no-store")
	return pageTmpl.Execute(c.Response().BodyWriter(), p)
}
