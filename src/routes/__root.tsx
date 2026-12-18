import { createRootRoute, HeadContent, Outlet, Scripts } from "@tanstack/react-router";
import { AuthProvider } from "@/lib/auth/provider";
import { PreviewHostBridge } from "@/components/preview-host-bridge";
import appCss from "../styles.css?url";
import ipadCss from "../ipad.css?url";

import { APP_NAME } from "@/lib/brand";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: APP_NAME },
      {
        name: "description",
        content:
          "A private daily desk: news, tasks, markets, and writing ideas. Briefs stay on your own model.",
      },
      { name: "theme-color", content: "#03060b" },
    ],
    links: [
      { rel: "icon", type: "image/svg+xml", href: "/favicon.svg" },
      { rel: "icon", type: "image/png", sizes: "32x32", href: "/icons/favicon-32.png" },
      { rel: "icon", type: "image/png", sizes: "16x16", href: "/icons/favicon-16.png" },
      { rel: "stylesheet", href: appCss },
      { rel: "stylesheet", href: ipadCss },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Newsreader:opsz,wght@6..72,500;6..72,600&family=Outfit:wght@400;500;600&display=swap",
      },
      { rel: "manifest", href: "/__grok/manifest.webmanifest" },
      { rel: "apple-touch-icon", href: "/__grok/icon-180.png" },
    ],
  }),
  component: () => (
    <html lang="en" data-theme="hud" data-font="system" data-ink="theme" data-shade="flat" data-glass="solid" data-density="comfortable" data-accent="theme" data-scheme="dark" suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body>
        <script
          dangerouslySetInnerHTML={{
            __html:
              "try{function carry(n,p){try{if(!localStorage.getItem(n)&&localStorage.getItem(p))localStorage.setItem(n,localStorage.getItem(p));}catch(e){}}carry('nuzehub','dprdesk');carry('nuzehub','inkdesk');carry('nuzehub-brain','dprdesk-brain');carry('nuzehub-brain','inkdesk-brain');var t=JSON.parse(localStorage.getItem('nuzehub')||'{}');var s=t.state||{};var dark=s.darkTheme||'hud';var light=s.lightTheme||'primer';var appearance=s.appearance;if(appearance!=='system'&&appearance!=='dark'&&appearance!=='light'){appearance=s.theme==='light'?'light':s.theme==='dark'?'dark':(s.darkTheme?'system':'dark');}var systemDark=matchMedia('(prefers-color-scheme: dark)').matches;var theme=appearance==='light'?light:appearance==='dark'?dark:(systemDark?dark:light);var ok={hud:1,slate:1,github:1,'github-dim':1,neon:1,graphite:1,midnight:1,primer:1,frost:1,daylight:1,linen:1};if(!ok[theme])theme=systemDark?'hud':'primer';var root=document.documentElement;root.dataset.theme=theme;root.dataset.scheme=(theme==='primer'||theme==='frost'||theme==='daylight'||theme==='linen')?'light':'dark';var font=s.font;if(font==='sans'||(font!=='serif'&&font!=='system'&&font!=='mono'))font='system';root.dataset.font=font;root.dataset.ink=s.ink==='soft'||s.ink==='high'?s.ink:'theme';root.dataset.shade=s.shade==='soft'||s.shade==='deep'?s.shade:'flat';root.dataset.glass=s.glass==='frosted'||s.glass==='clear'?s.glass:'solid';var p=s.prefs||{};root.dataset.density=p.density==='compact'?'compact':'comfortable';root.dataset.accent=p.accent&&p.accent!=='theme'?p.accent:'theme';}catch(e){}",
          }}
        />
        <PreviewHostBridge />
        <AuthProvider>
          <Outlet />
        </AuthProvider>
        <Scripts />
      </body>
    </html>
  ),
});
