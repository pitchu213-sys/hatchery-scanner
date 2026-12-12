import { createClient } from '@supabase/supabase-js'
import AsyncStorage from '@react-native-async-storage/async-storage'

export const SUPABASE_URL = 'https://dnnbswqpobvqxmozznra.supabase.co'
export const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRubmJzd3Fwb2J2cXhtb3p6bnJhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTE0NjExNjQsImV4cCI6MjEwNzAzNzE2NH0.y7T5IZ5ePn5krjreic7a1LBQ0A6UwkjMrXhD_4pPaAo'

// Client with persistent AsyncStorage for mobile session
export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    storage: AsyncStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
})
