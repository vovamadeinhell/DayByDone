const russian = new Intl.PluralRules('ru')

export function dayWord(days: number) {
  const form = russian.select(days)
  return form === 'one' ? 'день' : form === 'few' ? 'дня' : 'дней'
}
