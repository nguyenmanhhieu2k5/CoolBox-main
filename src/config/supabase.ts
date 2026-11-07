import { createClient } from '@supabase/supabase-js';

// Supabase configuration
// TODO: Replace these with your actual Supabase project credentials
const SUPABASE_URL = 'https://qptyymktomxachqqveqy.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFwdHl5bWt0b214YWNocXF2ZXF5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTM0NTAxMTEsImV4cCI6MjEwOTAyNjExMX0.KTKOVzfViUtgWlv87nIzKGpwhTXpUCRjENTCVIoR8z8';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
  },
  realtime: {
    params: {
      eventsPerSecond: 10,
    },
  },
});

// Database types
export interface DeviceState {
  id?: number;
  device_id: string;
  temperature: number | null;
  target_temperature: number;
  peltier_on: boolean;
  peltier_percent: number;
  fan_speed: number;
  auto_mode: boolean;
  wifi_connected: boolean;
  last_update: string;
  created_at?: string;
}

export interface DeviceCommand {
  id?: number;
  device_id: string;
  setpoint?: number;
  peltier_on?: boolean;
  peltier_percent?: number;
  fan_percent?: number;
  auto_enabled?: boolean;
  timestamp: string;
  processed?: boolean;
  created_at?: string;
}
