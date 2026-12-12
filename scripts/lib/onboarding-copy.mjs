import { assertContract as assert } from './contract.mjs'

export function assertOnboardingCopy(client) {
  // DSH 0.2.2-rc.5 minifies the client and uses backticks. Match the exact
  // Chinese value on each property without evaluating the upstream bundle.
  for (const [key, pattern] of [
    ['onboardingTitle', /[,{]\s*(["']?)onboardingTitle\1\s*:\s*(["'`])添加一个 API Key 开始使用\2\s*[,}]/u],
    ['onboardingSave', /[,{]\s*(["']?)onboardingSave\1\s*:\s*(["'`])保存并继续\2\s*[,}]/u],
  ]) {
    assert(pattern.test(client), `official onboarding client is missing the expected Chinese ${key}`)
  }
}
