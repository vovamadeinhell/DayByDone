#!/bin/zsh
set -eu
umask 077
cd "${0:A:h:h}"
if [[ ! -t 0 ]]; then
  print -u2 'Открой Терминал на Mac и выполни npm run telegram:login'
  exit 1
fi
print 'В @BotFather открой /mybots → своего бота → API Token.'
print 'Вставь только токен и нажми Enter. При вводе символы не отображаются.'
IFS= read -rs token
print
printf '%s' "$token" | node scripts/store-telegram-token.mjs
unset token
