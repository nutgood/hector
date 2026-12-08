import { copyFile, mkdir, rm } from 'node:fs/promises';
import { basename, join } from 'node:path';

const root = join(import.meta.dir, '..');
const src = join(root, 'src');
const out = join(root, 'dist');

const FONTS = [
  '@expo-google-fonts/space-grotesk/700Bold/SpaceGrotesk_700Bold.ttf',
  '@expo-google-fonts/manrope/400Regular/Manrope_400Regular.ttf',
  '@expo-google-fonts/manrope/600SemiBold/Manrope_600SemiBold.ttf',
  '@expo-google-fonts/jetbrains-mono/400Regular/JetBrainsMono_400Regular.ttf',
  '@expo-google-fonts/jetbrains-mono/500Medium/JetBrainsMono_500Medium.ttf',
];

await rm(out, { recursive: true, force: true });
await mkdir(join(out, 'fonts'), { recursive: true });

const result = await Bun.build({
  entrypoints: [join(src, 'setup.ts'), join(src, 'settings.ts')],
  outdir: out,
  target: 'browser',
  format: 'esm',
  minify: true,
  naming: '[name].js',
});
if (!result.success) {
  for (const log of result.logs) {
    console.error(log);
  }
  process.exit(1);
}

for (const page of ['setup.html', 'settings.html', 'pages.css']) {
  await copyFile(join(src, page), join(out, page));
}
for (const font of FONTS) {
  const path = Bun.resolveSync(font, root);
  await copyFile(path, join(out, 'fonts', basename(path)));
}
