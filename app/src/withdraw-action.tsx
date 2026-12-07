import { useState } from 'react'

export function WithdrawAction({ path, label, explanation, onSaved }: {
  path: string; label: string; explanation: string; onSaved: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function withdraw() {
    setBusy(true)
    setError('')
    try {
      const response = await fetch(path, { method: 'DELETE', signal: AbortSignal.timeout(12_000) })
      if (response.status === 409) {
        setError('This report can’t be withdrawn while a claim or handover needs attention, or after a verified return.')
      } else if (response.ok && (await response.json()).state === 'withdrawn') {
        onSaved()
      } else {
        setError('Withdrawal couldn’t be confirmed. Check your status before trying again.')
      }
    } catch {
      setError('Withdrawal couldn’t be confirmed. Check your status before trying again.')
    } finally {
      setBusy(false)
    }
  }

  return <details>
    <summary>{label}</summary>
    <p>{explanation}</p>
    <button className="account-button" type="button" disabled={busy} onClick={() => void withdraw()}>
      Confirm withdrawal
    </button>
    {error && <p role="status">{error}</p>}
  </details>
}
