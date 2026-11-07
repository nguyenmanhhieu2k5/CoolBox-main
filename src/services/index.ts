import { FirebaseCoolBoxService } from './firebaseCoolBoxService';
// import { SupabaseCoolBoxService } from './supabaseCoolBoxService';
// import { ESP32CoolBoxService } from './esp32CoolBoxService';
// import { MockCoolBoxService } from './mockCoolBoxService';
import type { CoolBoxService } from './types';

/**
 * Single swap point for the device backend.
 * Now using Firebase Realtime Database.
 * The app communicates with Firebase, and ESP32 also connects to Firebase.
 *
 * To use Supabase: uncomment SupabaseCoolBoxService and swap below.
 * To use direct ESP32 connection: uncomment ESP32CoolBoxService and swap below.
 * To use mock for testing UI: uncomment MockCoolBoxService and swap below.
 */
export const coolBox: CoolBoxService = new FirebaseCoolBoxService('coolbox-001');

export * from './types';
export * from './storage';
