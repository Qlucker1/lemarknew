import { build } from 'esbuild';
await build({ entryPoints:['src/hero/client.ts'], outfile:'public/hero-v12.js', banner:{js:'/* eslint-disable: generated from src/hero/client.ts */'}, bundle:true, minify:true, target:['es2020'], format:'iife' });
