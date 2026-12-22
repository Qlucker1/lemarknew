import original from '@/content/original-home.json';
import { heroHtml } from '@/hero/markup';

export const dynamic = 'force-static';

// Preserve the official site's HTML/CSS/runtime outside the one replaced intro.
export function GET() {
  return new Response(original.html
    .replace('href="/hero-v3.css"', 'href="/hero-v10.css"')
    .replace('src="/hero-v3.js"', 'src="/hero-v10.js"')
    .replace('<!--LEMARK_HERO-->', () => heroHtml), {
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}
