// Keep the request small and grounded. Exclude drafts, links, personal names,
// mood, IDs of users, and previously rejected suggestions from the evidence.
export function selectContext(data, question = '', now = new Date()) {
  const words = Array.from(new Set(question.toLowerCase().match(/[а-яёa-z0-9]{3,}/gi) || [])).slice(0, 20)
  const month = /за (?:последний )?месяц|30 дн/i.test(question)
  const since = month ? new Date(now.getTime() - 30 * 86400000).toISOString().slice(0, 10) : ''
  const rank = (e) => {
    const body = (e.project + ' ' + e.text + ' ' + e.skills.join(' ')).toLowerCase()
    let score = words.filter((w) => body.includes(w)).length
    if (/науч|изуч|узнал/i.test(question) && e.knowledge.length) score += 4
    if (/достиж|резюме|портфолио/i.test(question) && e.achievements.length) score += 4
    if (/отклад|проблем|сложност/i.test(question) && e.questions.length) score += 4
    if (!question && (e.questions.length || e.next.length)) score++
    return score
  }
  const candidates = data.entries.filter((e) => !e.rest && e.date >= since)
  const entries = candidates
    .map((e) => ({ e, score: rank(e) }))
    .sort((a, b) => b.score - a.score || b.e.date.localeCompare(a.e.date))
    .slice(0, 6)
    .map(({ e }) => {
      const row = { id: e.id, date: e.date, text: e.text.slice(0, 450), project: e.project }
      for (const k of [
        'tasks',
        'knowledge',
        'skills',
        'solutions',
        'achievements',
        'difficulties',
        'questions',
        'next',
      ]) {
        const relevant = e[k].filter((v) =>
          k === 'questions'
            ? !['solved', 'dismissed'].includes(data.issues[JSON.stringify([e.id, v])]?.status)
            : k !== 'next' || !data.dismissed.includes(v),
        )
        row[k] = relevant.slice(0, 3).map((v) => v.slice(0, 105))
      }
      return row
    })
  return {
    entries,
    profession: data.profile.profession,
    goals: data.profile.goals
      .filter((g) => !g.done)
      .slice(0, 6)
      .map((g) => g.title),
    projects: data.projects
      .filter((p) => !p.end)
      .slice(0, 8)
      .map((p) => p.name),
    dismissed: data.dismissed.slice(-5).map((s) => s.slice(0, 180)),
    totals: { entries: candidates.length, days: new Set(candidates.map((e) => e.date)).size },
  }
}
