'use client'

import { useEffect, useState } from 'react'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

let browserClient: Promise<SupabaseClient> | undefined

function getClient() {
  browserClient ??= fetch('/api/triage/session-config', { cache: 'no-store' })
    .then(async response => {
      if (!response.ok) throw new Error('Connexion Hatchery indisponible. Réessayez.')
      const { url, publicKey } = await response.json()
      return createClient(url, publicKey)
    }).catch(error => {
      browserClient = undefined
      throw error
    })
  return browserClient
}

export function useScannerSession() {
  const [client, setClient] = useState<SupabaseClient | null>(null)
  const [token, setToken] = useState<string | null>(null)
  const [checking, setChecking] = useState(true)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let active = true
    let unsubscribe: (() => void) | undefined
    setChecking(true)
    setError('')
    getClient().then(authClient => {
      if (!active) return
      setClient(authClient)
      const { data: { subscription } } = authClient.auth.onAuthStateChange((_event, session) => {
        setToken(session?.access_token ?? null)
        setChecking(false)
      })
      unsubscribe = () => subscription.unsubscribe()
    }).catch(() => {
      if (!active) return
      setError('Connexion Hatchery indisponible. Réessayez.')
      setChecking(false)
    })
    return () => { active = false; unsubscribe?.() }
  }, [attempt])

  return { client, token, checking, error, retry: () => setAttempt(value => value + 1) }
}
