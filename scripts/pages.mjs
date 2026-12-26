import { copyFile, writeFile } from 'node:fs/promises'

// Only the output of the browser build goes to the gh-pages branch.
await copyFile('LICENSE', 'dist/LICENSE')
await copyFile('node_modules/@fontsource-variable/manrope/LICENSE', 'dist/MANROPE-LICENSE.txt')
await writeFile('dist/.nojekyll', '')
