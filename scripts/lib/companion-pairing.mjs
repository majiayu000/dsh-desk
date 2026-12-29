import { setTimeout as delay } from 'node:timers/promises'

export async function waitForPairingResponse(expiresAt, request) {
  const remaining = expiresAt - Date.now()
  if (remaining > 0) {
    const signal = AbortSignal.timeout(remaining)
    try {
      while (!signal.aborted && Date.now() < expiresAt) {
        const response = await request(signal)
        if (response.status === 200) {
          const device = await response.json()
          if (device && !signal.aborted && Date.now() < expiresAt) return device
          break
        }
        if (response.status !== 204) throw new Error(`Pairing poll failed with ${response.status}`)
        await delay(1_000, undefined, { signal })
      }
    } catch (error) {
      if (!signal.aborted) throw error
    }
  }
  throw new Error('Pairing expired before a device responded')
}
