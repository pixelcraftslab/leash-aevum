import { build } from 'esbuild';
await build({
  entryPoints: ['web/app.js'],
  bundle: true,
  minify: true,
  format: 'esm',
  target: 'es2022',
  outfile: 'public/app.bundle.js',
  legalComments: 'none',
});
console.log('built public/app.bundle.js');
