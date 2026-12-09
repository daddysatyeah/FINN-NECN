try {
  const { privateReviewerMain } = await import('../server/reviewer.ts')
  await privateReviewerMain()
} catch {
  console.error('Private review could not start. Check locked dependencies, dedicated reviewer login, CA and private settings.')
  process.exitCode = 1
}
